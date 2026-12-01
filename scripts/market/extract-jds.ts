/**
 * Extract: data/jd/raw/ingested.jsonl -> data/jd/jd_structured.jsonl (COMMITTED).
 * Uses the FAST-tier LLM when ANTHROPIC_API_KEY is set (cached; never repeated at
 * runtime), otherwise the deterministic rule extractor, and records which was used.
 * Only extracted fields + a <=200-char scrubbed excerpt are written.
 */
import "../lib/env";
import fs from "node:fs";
import path from "node:path";
import { extractJD } from "@/lib/market/extract";
import { excerptOf } from "@/lib/market/scrub";
import type { RawPosting, RoleOrOther, StructuredJD } from "@/lib/market/types";
import type { Taxonomy } from "@/lib/engine/graph";
import taxonomy from "@/data/taxonomy/skills.json";
import { llmEnabled } from "@/lib/llm/config";

const IN = path.join(process.cwd(), "data", "jd", "raw", "ingested.jsonl");
const OUT = path.join(process.cwd(), "data", "jd", "jd_structured.jsonl");

async function main() {
  if (!fs.existsSync(IN)) return console.log("[extract] run `pnpm ingest` first.");
  const rows = fs.readFileSync(IN, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as RawPosting & { role: RoleOrOther });
  console.log(`[extract] ${rows.length} postings, method: ${llmEnabled() ? "LLM (FAST tier) with rule fallback" : "rule-based (no API key)"}`);
  const out: StructuredJD[] = [];
  const CONC = 4;
  let i = 0;
  const worker = async () => {
    while (i < rows.length) {
      const p = rows[i++];
      const r = await extractJD(p.description_text, taxonomy as Taxonomy);
      const role = p.role !== "other" ? p.role : (r.extraction.role_guess as RoleOrOther);
      out.push({
        id: `${p.source === "linkedin" ? "li" : "mn"}-${p.source_job_id}`,
        source: p.source,
        source_job_id: p.source_job_id,
        url: p.url,
        title: p.title,
        company: p.company,
        location: p.location,
        posted_at: p.posted_at ? p.posted_at.slice(0, 10) : null,
        retrieved_at: p.retrieved_at,
        role,
        excerpt: excerptOf(p.description_text),
        extraction: { ...r.extraction, salary_text: r.extraction.salary_text ?? p.salary_text ?? null },
        extraction_method: r.method,
        extraction_model: r.model,
        prompt_version: r.prompt_version,
        mapped: r.mapped,
        unmapped_skills: r.unmapped_skills,
        dropped_spans: r.dropped_spans,
        status: r.status,
      });
      if (out.length % 20 === 0) console.log(`[extract] ${out.length}/${rows.length}`);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  out.sort((a, b) => a.role.localeCompare(b.role) || a.id.localeCompare(b.id));
  fs.writeFileSync(OUT, out.map((j) => JSON.stringify(j)).join("\n") + "\n");
  const stats = out.reduce<Record<string, number>>((m, j) => ((m[`${j.role}/${j.status}`] = (m[`${j.role}/${j.status}`] ?? 0) + 1), m), {});
  console.log(`[extract] wrote ${out.length} -> data/jd/jd_structured.jsonl`, stats);
  console.log(`[extract] dropped evidence spans (not found in JD text): ${out.reduce((a, j) => a + j.dropped_spans, 0)}`);
}

main();
