/**
 * Build immutable market snapshots from data/intel/postings/postings.jsonl:
 *   pnpm intel:snapshot [--batches id1,id2] [--as-of YYYY-MM-DD]
 *
 * One snapshot per pathway x segment (all | entry | entry_plausible), geography India,
 * with city facets where n >= MIN_N_CITY. Files are write-once
 * (data/intel/snapshots/<id>.json); the id is a hash of scope, as_of, versions and the exact
 * input postings, so re-running on the same data is a no-op and changed data yields a new file.
 * index.json is regenerated from the files. Only licences in DISPLAYABLE_LICENCES are included;
 * --include-licences adds others for internal evaluation (marked internal_only in the index).
 */
import "../env";
import fs from "node:fs";
import model from "@/data/competency/model.json";
import { parseModel, PATHWAYS } from "@/lib/intel/competency/model";
import { buildSnapshot, DISPLAYABLE_LICENCES, MarketSnapshotV2, Segment } from "@/lib/intel/market/demand";
import type { LicenceTag, PostingRecord } from "@/lib/intel/pipeline/types";
import { p, readJson, readJsonl, runId, saveRun, writeImmutable, writeJson } from "@/lib/intel/store";
import { VERSIONS } from "@/lib/intel/versions";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const SEGMENTS: Segment[] = ["all", "entry", "entry_plausible"];

export interface SnapshotIndexEntry { id: string; file: string; as_of: string; family: string; segment: Segment; geography: string; n: number; displayable: boolean; batches: string[]; licences: Record<string, number>; versions: { extractor: string; competency_model: string; demand: string }; internal_only: boolean }

export function rebuildIndex(): SnapshotIndexEntry[] {
  const dir = p("snapshots");
  const entries = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => f.startsWith("ms2-") && f.endsWith(".json")).map((f) => {
    const s = readJson<MarketSnapshotV2>(`${dir}/${f}`, null as unknown as MarketSnapshotV2);
    return {
      id: s.id, file: f, as_of: s.as_of, family: s.scope.family, segment: s.scope.segment, geography: s.scope.geography, n: s.n, displayable: s.displayable, batches: s.inputs.batches, licences: s.inputs.licences,
      versions: { extractor: s.versions.extractor, competency_model: s.versions.competency_model, demand: s.versions.demand },
      internal_only: Object.keys(s.inputs.licences).some((l) => !DISPLAYABLE_LICENCES.includes(l as LicenceTag)),
    };
  }).sort((a, b) => a.as_of.localeCompare(b.as_of) || a.batches.length - b.batches.length || a.id.localeCompare(b.id));
  writeJson(p("snapshots", "index.json"), { schema: "meritly.market_snapshot_index/1", note: "Generated from the snapshot files. Snapshots are immutable; never edit them.", snapshots: entries });
  return entries;
}

function main() {
  const started = new Date().toISOString();
  const m = parseModel(model);
  let records = readJsonl<PostingRecord>(p("postings", "postings.jsonl"));
  const batches = arg("--batches")?.split(",");
  if (batches) records = records.filter((r) => r.batch_ids.some((b) => batches.includes(b)));
  const asOf = arg("--as-of") ? `${arg("--as-of")}T23:59:59Z` : `${records.map((r) => r.retrieved_at.slice(0, 10)).sort().pop()}T23:59:59Z`;
  const include = [...DISPLAYABLE_LICENCES, ...((arg("--include-licences")?.split(",") ?? []) as LicenceTag[])];
  const counts: Record<string, number> = { written: 0, unchanged: 0 };
  for (const family of PATHWAYS) for (const segment of SEGMENTS) {
    const s = buildSnapshot(records, { family, segment, geography: "India" }, { model: m, asOf, includeLicences: include });
    counts[writeImmutable(p("snapshots", `${s.id}.json`), s)]++;
    console.log(`[snapshot] ${family.padEnd(18)} ${segment.padEnd(15)} n=${String(s.n).padStart(3)} ${s.displayable ? "" : "(insufficient) "}top: ${s.competencies.slice(0, 4).map((c) => `${c.label} ${c.postings}/${s.n}`).join(" · ")}`);
  }
  const index = rebuildIndex();
  saveRun({
    run_id: runId("snapshot", started), source: "pipeline", kind: "snapshot", status: "success", started_at: started, finished_at: new Date().toISOString(),
    params: { as_of: asOf, batches: batches ?? "all", licences: include }, counts: { ...counts, index_entries: index.length }, requests: { ok: 0, failed: 0, cache_hits: 0 }, errors: [], versions: { ...VERSIONS, competency_model: m.version }, notes: [],
  });
  console.log(`[snapshot] ${counts.written} written, ${counts.unchanged} unchanged; index has ${index.length} snapshots`);
}

main();
