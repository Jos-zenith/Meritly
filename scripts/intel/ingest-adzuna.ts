/**
 * Adzuna ingestion (India):
 *   pnpm intel:adzuna [--max-pages 5] [--max-days-old 30]
 *
 * Needs ADZUNA_APP_ID, ADZUNA_APP_KEY and ADZUNA_USAGE (trial_evaluation | personal_research | licensed).
 * Without them the run is logged as skipped_unconfigured and nothing else changes.
 * Raw pages go to data/intel/raw/adzuna/<run>/ (gitignored); `pnpm intel:process` turns them into
 * posting records. A failed page keeps every page fetched before it (status "partial") and never
 * touches earlier runs, so an outage cannot erase existing records.
 */
import "../env";
import fs from "node:fs";
import { ADZUNA_ENV, ADZUNA_USAGES, AdzunaClient, type AdzunaUsage, type SearchParams } from "@/lib/intel/providers/adzuna";
import { ProviderHttp } from "@/lib/intel/providers/http";
import { p, runId, saveRun, writeJson } from "@/lib/intel/store";

/** One title-restricted query per pathway family; recall over precision, the classifier decides. */
export const QUERIES: Record<string, { family: string; params: SearchParams }> = {
  da: { family: "data_analyst", params: { title_only: "analyst", what: "data", sort_by: "date" } },
  bi: { family: "data_analyst", params: { title_only: "business intelligence", sort_by: "date" } },
  be: { family: "backend_dev", params: { title_only: "backend", sort_by: "date" } },
  be2: { family: "backend_dev", params: { title_only: "java developer", sort_by: "date" } },
  ml: { family: "ml_engineer", params: { title_only: "machine learning", sort_by: "date" } },
  ai: { family: "ml_engineer", params: { title_only: "ai engineer", sort_by: "date" } },
  fe: { family: "frontend_fullstack", params: { title_only: "frontend", sort_by: "date" } },
};

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const started = new Date().toISOString();
  const run = runId("adzuna", started);
  const usage = process.env[ADZUNA_ENV.usage] as AdzunaUsage | undefined;
  const http = new ProviderHttp({ provider: "adzuna", minIntervalMs: 1000, timeoutMs: 20_000, retries: 3 });
  const client = new AdzunaClient(http);
  const base = { run_id: run, source: "adzuna", kind: "postings" as const, started_at: started, versions: {}, notes: [] as string[] };
  if (!client.configured || !usage || !(ADZUNA_USAGES as readonly string[]).includes(usage)) {
    const missing = [!process.env[ADZUNA_ENV.id] && ADZUNA_ENV.id, !process.env[ADZUNA_ENV.key] && ADZUNA_ENV.key, !(ADZUNA_USAGES as readonly string[]).includes(usage ?? "") && `${ADZUNA_ENV.usage} (${ADZUNA_USAGES.join(" | ")})`].filter(Boolean);
    saveRun({ ...base, status: "skipped_unconfigured", finished_at: new Date().toISOString(), params: {}, counts: {}, requests: { ok: 0, failed: 0, cache_hits: 0 }, errors: [`missing ${missing.join(", ")}`], notes: ["Register at https://developer.adzuna.com/signup. Commercial use needs a licence agreement with Adzuna."] });
    console.log(`[adzuna] not configured: missing ${missing.join(", ")}. Logged as skipped_unconfigured.`);
    return;
  }
  const dir = p("raw", "adzuna", run);
  fs.mkdirSync(dir, { recursive: true });
  const maxPages = Number(arg("--max-pages") ?? 5), maxDays = Number(arg("--max-days-old") ?? 30);
  const errors: string[] = [];
  const counts: Record<string, number> = {};
  for (const [key, q] of Object.entries(QUERIES)) {
    const r = await client.searchAll("in", { ...q.params, max_days_old: maxDays }, { maxPages, perPage: 50 });
    for (const pg of r.pages) writeJson(`${dir}/page-${key}-${String(pg.page).padStart(3, "0")}.json`, { query_key: key, page: pg.page, body: pg.raw });
    counts[`${key}_jobs`] = r.pages.reduce((a, pg) => a + pg.jobs.length, 0);
    counts[`${key}_invalid`] = r.pages.reduce((a, pg) => a + pg.invalid, 0);
    if (r.pages[0]?.count !== undefined && r.pages[0]?.count !== null) counts[`${key}_reported_total`] = r.pages[0].count!;
    if (r.error) errors.push(`${key}: ${r.error.message}`);
  }
  writeJson(`${dir}/meta.json`, { usage, retrieved_at: started, queries: Object.fromEntries(Object.entries(QUERIES).map(([k, q]) => [k, { what: JSON.stringify(q.params), family: q.family }])), max_pages: maxPages, max_days_old: maxDays });
  saveRun({
    ...base, status: errors.length ? (Object.values(counts).some((v) => v > 0) ? "partial" : "failed") : "success", finished_at: new Date().toISOString(),
    params: { country: "in", max_pages: maxPages, max_days_old: maxDays, usage }, counts,
    requests: { ok: http.log.filter((l) => l.ok).length, failed: http.log.filter((l) => !l.ok).length, cache_hits: 0 }, errors,
    notes: usage === "licensed" ? [] : [`ADZUNA_USAGE=${usage}: Adzuna-derived aggregates are excluded from displayed snapshots.`],
  });
  console.log(`[adzuna] run ${run}:`, counts, errors.length ? `errors: ${errors.join("; ")}` : "");
}

main().catch((e) => { console.error(e); process.exit(1); });
