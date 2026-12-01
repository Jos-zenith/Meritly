/**
 * O*NET reference refresh (US occupational data; supplementary only):
 *   pnpm intel:onet
 *
 * Needs ONET_API_KEY (https://services.onetcenter.org/developer/signup). Without it the run is
 * logged as skipped_unconfigured. With it: records the database release (/about/), searches
 * one keyword per pathway, and stores tasks, skills, knowledge, abilities, work activities and
 * technology skills of the top matches under data/intel/reference/onet/<database release>/.
 * Terms: attribution link to O*NET Web Services near any use; data must not be altered;
 * throttled above 5 requests/second or 50,000/day (this script waits 300 ms between requests).
 */
import "../env";
import { ProviderHttp } from "@/lib/intel/providers/http";
import { ONET_KEY_ENV, OnetClient, type OnetDetail } from "@/lib/intel/providers/onet";
import { p, runId, saveRun, writeJson } from "@/lib/intel/store";

export const ONET_QUERIES: Record<string, string> = { data_analyst: "data analyst", backend_dev: "software developer", ml_engineer: "machine learning", frontend_fullstack: "web developer" };
const DETAILS: OnetDetail[] = ["tasks", "skills", "knowledge", "abilities", "work_activities", "technology_skills"];

async function main() {
  const started = new Date().toISOString();
  const http = new ProviderHttp({ provider: "onet", cacheDir: ".data/intel-cache/onet", minIntervalMs: 300 });
  const onet = new OnetClient(http);
  const base = { run_id: runId("onet", started), source: "onet", kind: "reference" as const, started_at: started, notes: [] as string[] };
  if (!onet.configured) {
    saveRun({ ...base, status: "skipped_unconfigured", finished_at: new Date().toISOString(), params: {}, counts: {}, requests: { ok: 0, failed: 0, cache_hits: 0 }, errors: [`missing ${ONET_KEY_ENV}`], versions: {}, notes: ["Register at https://services.onetcenter.org/developer/signup and set ONET_API_KEY."] });
    console.log(`[onet] not configured: set ${ONET_KEY_ENV}. Logged as skipped_unconfigured.`);
    return;
  }
  const errors: string[] = [];
  const about = await onet.about();
  const searches: Record<string, { code: string; title: string }[]> = {};
  const details: Record<string, unknown[]> = {};
  for (const [pathway, kw] of Object.entries(ONET_QUERIES)) {
    try {
      const hits = await onet.search(kw, 5);
      searches[pathway] = hits.map((h) => ({ code: h.code, title: h.title }));
      for (const h of hits.slice(0, 2)) for (const d of DETAILS) {
        try { details[`${h.code}:${d}`] = await onet.details(h.code, d); } catch (e) { errors.push((e as Error).message); }
      }
    } catch (e) { errors.push((e as Error).message); }
  }
  const dir = p("reference", "onet", about.database.replace(/[^A-Za-z0-9.]+/g, "_"));
  const meta = { source: "O*NET Web Services v2", api_version: about.api_version, database: about.database, taxonomy: about.taxonomy, retrieved_at: started, attribution: "This product uses O*NET Web Services (https://services.onetcenter.org/), U.S. Department of Labor, Employment and Training Administration.", note: "US occupational reference data. Never shown as Indian hiring evidence." };
  writeJson(`${dir}/searches.json`, { ...meta, searches });
  writeJson(`${dir}/details.json`, { ...meta, details });
  saveRun({ ...base, status: errors.length ? "partial" : "success", finished_at: new Date().toISOString(), params: { queries: ONET_QUERIES }, counts: { occupations: Object.values(searches).flat().length, detail_sets: Object.keys(details).length }, requests: { ok: http.log.filter((l) => l.ok).length, failed: http.log.filter((l) => !l.ok).length, cache_hits: http.log.filter((l) => l.cache === "hit").length }, errors, versions: { onet_database: about.database, api: about.api_version } });
  console.log(`[onet] ${about.database}: ${Object.values(searches).flat().length} occupations, ${Object.keys(details).length} detail sets, ${errors.length} errors`);
}

main().catch((e) => { console.error(e); process.exit(1); });
