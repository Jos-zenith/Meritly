/**
 *   pnpm intel:quality   -> data/intel/quality/latest.json + docs/intel/DATA_QUALITY.md
 */
import "../env";
import fs from "node:fs";
import path from "node:path";
import type { PostingRecord } from "@/lib/intel/pipeline/types";
import { qualityMarkdown, qualityReport } from "@/lib/intel/quality";
import { listRuns, p, readJsonl, writeJson } from "@/lib/intel/store";

const records = readJsonl<PostingRecord>(p("postings", "postings.jsonl"));
const runs = listRuns();
const lastProcess = runs.filter((r) => r.kind === "processing" && r.status === "success").pop();
const q = qualityReport(records, runs, lastProcess?.counts.input ?? records.length, lastProcess?.counts.merged_reobservations ?? 0);
writeJson(p("quality", "latest.json"), q);
const md = path.join(process.cwd(), "docs", "intel", "DATA_QUALITY.md");
fs.mkdirSync(path.dirname(md), { recursive: true });
fs.writeFileSync(md, qualityMarkdown(q));
console.log(`[quality] ${q.ingestion.valid} valid, ${q.ingestion.duplicates} duplicates, ${q.classification.unclassified} unclassified, ${q.skills.low_confidence_kept_not_counted} low-confidence links -> docs/intel/DATA_QUALITY.md`);
