/**
 * NCO 2015 controlled ingestion (no API exists):
 *   pnpm intel:nco
 *
 * 1. Download Volume I from dge.gov.in into data/intel/raw/nco2015/ (gitignored) if missing.
 * 2. Check its SHA-256 against the recorded value (a changed document is never parsed silently).
 * 3. Dump word coordinates (Python + PyMuPDF), parse the concordance table.
 * 4. Write data/intel/reference/nco2015/{source,records}.json: the ICT-relevant occupations and
 *    their full ancestor chain. The complete parse stays in the raw folder.
 *
 * Review status: every record starts "auto_extracted". Records on pages listed in SPOT_CHECKED
 * were compared with the rendered PDF page by the agent that built this pipeline
 * ("agent_spot_checked"); "human_verified" is reserved for a person (scripts/intel/review.ts).
 */
import "../env";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isRelevant, NcoRecord, parseConcordance } from "@/lib/intel/providers/nco";
import { p, readJson, runId, saveRun, sha256, writeJson } from "@/lib/intel/store";
import { VERSIONS } from "@/lib/intel/versions";

export const NCO_SOURCE = {
  document: "National Classification of Occupations – 2015, Volume I (Code Structure)",
  publisher: "Directorate General of Employment, Ministry of Labour & Employment, Government of India",
  url: "https://dge.gov.in/sites/default/files/2024-05/National_Classification_of_Occupations_Vol_I-2015.pdf",
  landing_page: "https://dge.gov.in/nco-2015",
  sha256: "4543dede4ac9a8e6d7c5ea82914382c00e39755c778472e69f3186da4546d839",
  bytes: 7115143,
  server_last_modified: "Fri, 10 May 2024 09:28:12 GMT",
  section: "Concordance Table (printed pages 33-238 = PDF pages 45-250)",
  pdf_pages: [45, 250] as [number, number],
  terms: "dge.gov.in Terms & Conditions (fetched 30 Nov 2026) grant no explicit reuse licence; material is provided 'as is' and 'cannot be guaranteed ... [to be an] exact reproduction of officially adopted text'. Codes and titles are used as reference identifiers with attribution; the PDF is not redistributed.",
  other_volumes: [
    "https://dge.gov.in/sites/default/files/2024-05/National_Classification_of_Occupations_Vol_II-A-2015.pdf",
    "https://dge.gov.in/sites/default/files/2024-05/National_Classification_of_Occupations_Vol_II-B-2015.pdf",
  ],
};

/** Printed pages compared against the rendered PDF on 30 Nov 2026 (every row matched). */
const SPOT_CHECKED = [47, 71, 72];

async function main() {
  const started = new Date().toISOString();
  const rawDir = p("raw", "nco2015");
  fs.mkdirSync(rawDir, { recursive: true });
  const pdf = path.join(rawDir, "NCO_2015_Vol_I.pdf");
  const errors: string[] = [];
  if (!fs.existsSync(pdf)) {
    const res = await fetch(NCO_SOURCE.url);
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    fs.writeFileSync(pdf, Buffer.from(await res.arrayBuffer()));
  }
  const hash = sha256(fs.readFileSync(pdf));
  if (hash !== NCO_SOURCE.sha256) {
    errors.push(`SHA-256 mismatch: expected ${NCO_SOURCE.sha256}, got ${hash}. The official document changed; review it and update NCO_SOURCE before parsing.`);
    saveRun({ run_id: runId("nco2015", started), source: "nco2015", kind: "reference", status: "failed", started_at: started, finished_at: new Date().toISOString(), params: {}, counts: {}, requests: { ok: 1, failed: 0, cache_hits: 0 }, errors, versions: { nco_extractor: VERSIONS.nco_extractor }, notes: [] });
    throw new Error(errors[0]);
  }
  const words = path.join(rawDir, "vol1-words.json");
  const py = process.env.PYTHON || "python";
  execFileSync(py, ["-I", path.join("scripts", "intel", "nco", "dump_words.py"), pdf, words, String(NCO_SOURCE.pdf_pages[0]), String(NCO_SOURCE.pdf_pages[1])], { stdio: "inherit" });
  const dump = JSON.parse(fs.readFileSync(words, "utf8"));
  const { records, warnings } = parseConcordance(dump.pages, NCO_SOURCE.document, { method: VERSIONS.nco_extractor });

  const now = started.slice(0, 10);
  for (const r of records) if (r.source.printed_page && SPOT_CHECKED.includes(r.source.printed_page) && r.extraction.confidence === "high") {
    r.review = { status: "agent_spot_checked", by: "Meritly intelligence agent (Claude)", at: now, note: `Compared with rendered PDF page ${r.source.pdf_page} (printed ${r.source.printed_page}).` };
  }
  // Keep a reviewer's earlier decision when the same code and title come back.
  const prev = readJson<{ records: NcoRecord[] }>(p("reference", "nco2015", "records.json"), { records: [] }).records;
  const prevBy = new Map(prev.map((r) => [r.code, r]));
  for (const r of records) {
    const o = prevBy.get(r.code);
    if (o && o.review.status === "human_verified" && o.title === r.title) r.review = o.review;
  }
  writeJson(path.join(rawDir, "all-records.json"), { records });

  const byCode = new Map(records.map((r) => [r.code, r]));
  const keep = new Set<string>();
  for (const r of records) if (r.level === "occupation" || r.level === "family" ? isRelevant(r.code) : false) {
    for (let c: string | null = r.code; c; c = byCode.get(c)?.parent_code ?? null) keep.add(c);
  }
  const subset = records.filter((r) => keep.has(r.code));
  const levels = (rs: NcoRecord[]) => rs.reduce<Record<string, number>>((m, r) => ((m[r.level] = (m[r.level] ?? 0) + 1), m), {});
  const conf = (rs: NcoRecord[]) => rs.reduce<Record<string, number>>((m, r) => ((m[r.extraction.confidence] = (m[r.extraction.confidence] ?? 0) + 1), m), {});
  writeJson(p("reference", "nco2015", "source.json"), {
    ...NCO_SOURCE, retrieved_at: started, extractor: VERSIONS.nco_extractor,
    parse: { records_total: records.length, levels: levels(records), confidence: conf(records), warnings },
    committed_subset: { rule: "ICT-relevant families and occupations (RELEVANT_PREFIXES in lib/intel/providers/nco.ts) plus their ancestors", records: subset.length, levels: levels(subset), confidence: conf(subset) },
    review: { spot_checked_printed_pages: SPOT_CHECKED, human_verified: records.filter((r) => r.review.status === "human_verified").length },
  });
  writeJson(p("reference", "nco2015", "records.json"), { source: NCO_SOURCE.url, sha256: hash, extractor: VERSIONS.nco_extractor, records: subset });
  saveRun({
    run_id: runId("nco2015", started), source: "nco2015", kind: "reference", status: "success", started_at: started, finished_at: new Date().toISOString(),
    params: { pdf_pages: NCO_SOURCE.pdf_pages }, counts: { records: records.length, committed: subset.length, low_confidence: records.filter((r) => r.extraction.confidence === "low").length, warnings: warnings.length },
    requests: { ok: 1, failed: 0, cache_hits: 0 }, errors, versions: { nco_extractor: VERSIONS.nco_extractor }, notes: [],
  });
  console.log(`[nco] parsed ${records.length} records`, levels(records), conf(records), `| committed ${subset.length} ICT-relevant | ${warnings.length} warnings`);
}

main().catch((e) => { console.error(e); process.exit(1); });
