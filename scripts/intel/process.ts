/**
 * Process every raw batch into normalised posting records:
 *   pnpm intel:process [--as-of YYYY-MM-DD]
 *
 * Inputs (raw, gitignored):  data/jd/raw/linkedin-*.jsonl     legacy scrape batches (licence: unlicensed_scrape_legacy)
 *                            data/intel/raw/adzuna/<run>/page-*.json   Adzuna pages (licence from the run's ADZUNA_USAGE)
 * Output (committed):        data/intel/postings/postings.jsonl   excerpts only, no full text
 *
 * as_of defaults to the latest retrieval date in the inputs (NOT the clock), so re-running on
 * the same inputs with the same versions reproduces the file byte for byte. Raw inputs are never
 * modified; a provider outage only means fewer new batches, existing records are rebuilt from raw.
 */
import "../env";
import fs from "node:fs";
import path from "node:path";
import model from "@/data/competency/model.json";
import { parseModel } from "@/lib/intel/competency/model";
import { parseSearchPage, type AdzunaUsage } from "@/lib/intel/providers/adzuna";
import { processPostings } from "@/lib/intel/pipeline/process";
import { fromAdzuna, fromLinkedInLegacy } from "@/lib/intel/pipeline/sources";
import type { SourcePosting } from "@/lib/intel/pipeline/types";
import { loadReferenceIndex } from "@/lib/intel/reference";
import { p, readJson, runId, saveRun, writeJsonl } from "@/lib/intel/store";
import { VERSIONS } from "@/lib/intel/versions";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

export function loadSources(): { postings: SourcePosting[]; unparseable: Record<string, number>; batches: string[] } {
  const postings: SourcePosting[] = [];
  const unparseable: Record<string, number> = {};
  const batches: string[] = [];
  const legacyDir = path.join(process.cwd(), "data", "jd", "raw");
  if (fs.existsSync(legacyDir)) for (const f of fs.readdirSync(legacyDir).filter((x) => /^linkedin-.*\.jsonl$/.test(x)).sort()) {
    const batch = `linkedin_legacy:${f.replace(/\.jsonl$/, "")}`;
    batches.push(batch);
    for (const line of fs.readFileSync(path.join(legacyDir, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      const s = fromLinkedInLegacy(JSON.parse(line), batch);
      if (s) postings.push(s); else unparseable[batch] = (unparseable[batch] ?? 0) + 1;
    }
  }
  const adz = p("raw", "adzuna");
  if (fs.existsSync(adz)) for (const run of fs.readdirSync(adz).sort()) {
    const meta = readJson<{ usage: AdzunaUsage; retrieved_at: string; queries: Record<string, { what: string; family: string }> } | null>(path.join(adz, run, "meta.json"), null);
    if (!meta) continue;
    const batch = `adzuna:${run}`;
    batches.push(batch);
    for (const f of fs.readdirSync(path.join(adz, run)).filter((x) => /^page-.*\.json$/.test(x)).sort()) {
      const body = readJson<{ query_key: string; page: number; body: unknown }>(path.join(adz, run, f), { query_key: "", page: 0, body: null });
      const page = parseSearchPage(body.page, body.body);
      unparseable[batch] = (unparseable[batch] ?? 0) + page.invalid;
      for (const j of page.jobs) postings.push(fromAdzuna(j, batch, meta.retrieved_at, meta.usage, meta.queries[body.query_key]));
    }
  }
  return { postings, unparseable, batches };
}

function main() {
  const started = new Date().toISOString();
  const m = parseModel(model);
  const { postings, unparseable, batches } = loadSources();
  const asOf = arg("--as-of") ?? (postings.map((x) => x.retrieved_at.slice(0, 10)).sort().pop() ?? started.slice(0, 10));
  const { records, stats } = processPostings(postings, { model: m, ref: loadReferenceIndex(), asOf: `${asOf}T23:59:59Z` });
  writeJsonl(p("postings", "postings.jsonl"), records);
  const valid = records.filter((r) => r.status === "valid");
  const fam = (f: string) => valid.filter((r) => r.families.some((x) => x.family === f && x.confidence !== "low")).length;
  saveRun({
    run_id: runId("process", started), source: "pipeline", kind: "processing", status: "success", started_at: started, finished_at: new Date().toISOString(),
    params: { as_of: asOf, batches }, counts: { ...stats, unparseable_source_rows: Object.values(unparseable).reduce((a, b) => a + b, 0), data_analyst: fam("data_analyst"), backend_dev: fam("backend_dev"), ml_engineer: fam("ml_engineer"), frontend_fullstack: fam("frontend_fullstack"), unclassified: valid.filter((r) => !r.families.some((f) => f.confidence !== "low")).length },
    requests: { ok: 0, failed: 0, cache_hits: 0 }, errors: [], versions: { ...VERSIONS, competency_model: m.version }, notes: [],
  });
  console.log(`[process] as_of ${asOf}: ${stats.input} source rows from ${batches.length} batches -> ${stats.valid} valid, ${stats.duplicates} duplicates, ${stats.merged_reobservations} re-observations merged, ${stats.rejected} rejected`);
  console.log(`[process] families (>= medium confidence): DA ${fam("data_analyst")}, Backend ${fam("backend_dev")}, AI/ML ${fam("ml_engineer")}, Frontend ${fam("frontend_fullstack")}, unclassified ${valid.filter((r) => !r.families.some((f) => f.confidence !== "low")).length} (no family at >= medium confidence)`);
}

main();
