/**
 * Adzuna job search adapter. Contract from Adzuna's published OpenAPI 3.1 spec
 * (https://developer.adzuna.com/swagger/spec/test2.json, retrieved 30 Nov 2026):
 *
 *   GET https://api.adzuna.com/v1/api/jobs/{country}/search/{page}   (page >= 1; country includes "in")
 *       required app_id, app_key; optional results_per_page, what, what_and, what_phrase, what_or,
 *       what_exclude, title_only, where, distance, location0..7, max_days_old, category,
 *       sort_by (default|hybrid|date|salary|relevance), sort_dir (up|down), salary_min, salary_max,
 *       salary_include_unknown, full_time, part_time, contract, permanent, company
 *   200 { count, mean, results[{ id, title, description ("truncated to 500 characters"), created,
 *         redirect_url, adref, latitude, longitude, location{display_name, area[]}, category{label,tag},
 *         company{display_name}, salary_min, salary_max, salary_is_predicted ('0'|'1'),
 *         contract_time (full_time|part_time), contract_type }] }
 *   Also /jobs/{country}/categories, /histogram, /top_companies, /geodata, /history, /version.
 *
 * Not stated in the docs: maximum results_per_page and numeric rate limits ("shown in your
 * account"). This adapter requests 50 per page and spaces requests >= 1 s; adjust to the
 * account dashboard.
 *
 * TERMS (developer.adzuna.com/docs/terms_of_service): permitted uses are personal job search,
 * publishing Adzuna listings, Jobsworth estimates, personal and academic research. "Any other
 * use, including commercial analysis ... requires our written agreement." Commercial
 * organisations get a 14-day trial "strictly for the purpose of validating the general
 * coverage and quality of the data"; aggregates (vacancy counts, average salaries) may not be
 * used for ongoing work without written consent. Displayed listings need "Adzuna" attribution
 * linked to the local domain, and data must be removed on termination.
 * ADZUNA_USAGE therefore tags every record; the market engine only displays Adzuna-derived
 * aggregates when ADZUNA_USAGE=licensed.
 */
import { z } from "zod/v4";
import { ProviderError, ProviderHttp } from "./http";

export const ADZUNA_BASE = "https://api.adzuna.com/v1/api";
export const ADZUNA_ENV = { id: "ADZUNA_APP_ID", key: "ADZUNA_APP_KEY", usage: "ADZUNA_USAGE" } as const;
export const ADZUNA_USAGES = ["trial_evaluation", "personal_research", "licensed"] as const;
export type AdzunaUsage = (typeof ADZUNA_USAGES)[number];

const Job = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  title: z.string(),
  description: z.string(),
  created: z.string(),
  redirect_url: z.string().optional(),
  adref: z.string().optional(),
  location: z.object({ display_name: z.string().optional(), area: z.array(z.string()).optional() }).partial().optional(),
  category: z.object({ label: z.string().optional(), tag: z.string().optional() }).partial().optional(),
  company: z.object({ display_name: z.string().optional() }).partial().optional(),
  salary_min: z.number().optional(),
  salary_max: z.number().optional(),
  salary_is_predicted: z.union([z.literal("0"), z.literal("1"), z.literal(0), z.literal(1)]).optional(),
  contract_time: z.string().optional(),
  contract_type: z.string().optional(),
});
const SearchResponse = z.object({ count: z.number().optional(), mean: z.number().optional(), results: z.array(z.unknown()) });

export type AdzunaJob = z.infer<typeof Job>;

export interface AdzunaPage { page: number; count: number | null; jobs: AdzunaJob[]; invalid: number; raw: unknown }

export function parseSearchPage(page: number, body: unknown): AdzunaPage {
  const r = SearchResponse.safeParse(body);
  if (!r.success) throw new ProviderError("adzuna", "invalid_response", `search page ${page}: ${r.error.issues[0]?.message}`);
  const jobs: AdzunaJob[] = [];
  let invalid = 0;
  for (const j of r.data.results) {
    const p = Job.safeParse(j);
    if (p.success) jobs.push(p.data);
    else invalid++;
  }
  return { page, count: r.data.count ?? null, jobs, invalid, raw: body };
}

export interface SearchParams { what?: string; title_only?: string; where?: string; max_days_old?: number; category?: string; sort_by?: string; what_exclude?: string }

export class AdzunaClient {
  constructor(private http: ProviderHttp, private creds = { id: process.env[ADZUNA_ENV.id], key: process.env[ADZUNA_ENV.key] }) {}

  get configured() { return !!(this.creds.id && this.creds.key); }

  private url(path: string, q: Record<string, string | number | undefined>) {
    const u = new URL(`${ADZUNA_BASE}${path}`);
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
    return u.toString();
  }

  async searchPage(country: string, page: number, params: SearchParams, perPage = 50): Promise<AdzunaPage> {
    if (!this.configured) throw new ProviderError("adzuna", "unconfigured", `set ${ADZUNA_ENV.id} and ${ADZUNA_ENV.key} (register at https://developer.adzuna.com/signup)`);
    const body = await this.http.getJson(this.url(`/jobs/${country}/search/${page}`, { ...params, results_per_page: perPage, "content-type": "application/json" }), { secretParams: { app_id: this.creds.id!, app_key: this.creds.key! }, cache: false });
    return parseSearchPage(page, body);
  }

  /**
   * Pages through results until a short/empty page, `maxPages`, or an error. Pages fetched
   * before an error are returned with the error, so a partial run keeps what it got.
   */
  async searchAll(country: string, params: SearchParams, opts: { maxPages?: number; perPage?: number } = {}): Promise<{ pages: AdzunaPage[]; error: ProviderError | null }> {
    const pages: AdzunaPage[] = [];
    const max = opts.maxPages ?? 10, per = opts.perPage ?? 50;
    for (let page = 1; page <= max; page++) {
      try {
        const r = await this.searchPage(country, page, params, per);
        pages.push(r);
        if (r.jobs.length + r.invalid < per) break;
        if (r.count !== null && page * per >= r.count) break;
      } catch (e) {
        return { pages, error: e instanceof ProviderError ? e : new ProviderError("adzuna", "network", String(e)) };
      }
    }
    return { pages, error: null };
  }
}
