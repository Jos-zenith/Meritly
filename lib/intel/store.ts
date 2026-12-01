/**
 * File store for the intelligence engine (Supabase tables in
 * supabase/migrations/0002_market_intelligence.sql mirror these records).
 *
 *   data/intel/raw/                 raw provider payloads, full text (GITIGNORED)
 *   data/intel/reference/<scheme>/  ESCO / NCO 2015 / O*NET reference records (committed)
 *   data/intel/postings/            normalised posting records, excerpts only (committed)
 *   data/intel/snapshots/           immutable market snapshots + index.json (committed)
 *   data/intel/runs/                ingestion run logs (committed)
 *   data/intel/quality/             data-quality reports (committed)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const INTEL_DIR = () => process.env.INTEL_DATA_DIR || path.join(process.cwd(), "data", "intel");
export const p = (...parts: string[]) => path.join(INTEL_DIR(), ...parts);

export const sha256 = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");

/** JSON with a trailing newline; stable because callers build objects in a fixed order. */
export function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 1) + "\n");
}

export function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { return fallback; }
}

export function writeJsonl(file: string, rows: unknown[]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}

export function readJsonl<T>(file: string): T[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
}

/**
 * Write-once: an existing file is never overwritten. Same content -> no-op;
 * different content -> error (a snapshot id is a content hash, so this means a bug).
 */
export function writeImmutable(file: string, data: unknown): "written" | "unchanged" {
  const body = JSON.stringify(data, null, 1) + "\n";
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, "utf8") === body) return "unchanged";
    throw new Error(`refusing to overwrite immutable file ${file}`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  return "written";
}

export interface RunLog {
  run_id: string;
  source: string;
  kind: "reference" | "postings" | "processing" | "snapshot";
  status: "success" | "partial" | "failed" | "skipped_unconfigured";
  started_at: string;
  finished_at: string;
  params: Record<string, unknown>;
  counts: Record<string, number>;
  requests: { ok: number; failed: number; cache_hits: number };
  errors: string[];
  versions: Record<string, string>;
  notes: string[];
}

export function saveRun(run: RunLog) {
  writeJson(p("runs", `${run.run_id}.json`), run);
}

export function listRuns(): RunLog[] {
  const dir = p("runs");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJson<RunLog>(path.join(dir, f), null as unknown as RunLog)).filter(Boolean).sort((a, b) => a.started_at.localeCompare(b.started_at));
}

export const runId = (source: string, at: string) => `${at.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${source}`;
