/**
 * O*NET Web Services v2 adapter. Contract taken from the published OpenAPI 3.1
 * description (https://services.onetcenter.org/reference/openapi.json, "O*NET Web
 * Services API" 2.0.0, retrieved 30 Nov 2026):
 *
 *   server   https://api-v2.onetcenter.org/
 *   auth     header X-API-Key (not accepted in the query string); 401 when missing/invalid
 *   GET /about/                                        -> { api_version, database{name,url}, taxonomy{name,url} }
 *   GET /online/search?keyword&start&end               -> { start, end, total, next?, occupation[{code,title,href,tags}] }
 *   GET /online/occupations/{code}/                    -> { code, title, sample_of_reported_titles?, ... }
 *   GET /online/occupations/{code}/details/tasks       -> { ..., task[{id,title,importance?,category?}] }
 *   GET /online/occupations/{code}/details/{skills|knowledge|abilities|work_activities}
 *                                                      -> { ..., element[{id,name,description,importance?}] }
 *   GET /online/occupations/{code}/details/technology_skills
 *                                                      -> { ..., category[{code,title,example_more[{title,hot_technology?,in_demand?,percentage?}]}] }
 *   errors   401 (key), 422 { error } (bad parameter)
 *   paging   start (1-based) / end, `next` present while more results exist
 *   limits   Terms: throttled above 5 requests/second or 50,000/day; wait >= 200 ms after a 429.
 *
 * O*NET describes US occupations. It supplements occupational understanding and
 * must never be shown as Indian hiring evidence.
 */
import { ProviderError, ProviderHttp } from "./http";

export const ONET_BASE = "https://api-v2.onetcenter.org";
export const ONET_KEY_ENV = "ONET_API_KEY";

export type OnetDetail = "tasks" | "skills" | "knowledge" | "abilities" | "work_activities" | "technology_skills";

export interface OnetOccupationHit { code: string; title: string; bright_outlook: boolean }
export interface OnetElement { scheme: "onet_element"; occupation_code: string; detail: Exclude<OnetDetail, "tasks" | "technology_skills">; id: string; name: string; description: string | null; importance: number | null }
export interface OnetTask { scheme: "onet_task"; occupation_code: string; id: string; title: string; importance: number | null; category: string | null }
export interface OnetTechnology { scheme: "onet_technology"; occupation_code: string; category_code: number; category: string; example: string; hot_technology: boolean; in_demand: boolean; percentage: number | null }
export interface OnetAbout { api_version: string; database: string; taxonomy: string }

type Json = Record<string, unknown>;
const arr = (x: unknown): Json[] => (Array.isArray(x) ? (x as Json[]) : []);
const num = (x: unknown) => (typeof x === "number" ? x : null);

function paged(j: Json, key: string): { items: Json[]; total: number; hasNext: boolean } {
  if (typeof j.total !== "number" || !Array.isArray(j[key])) throw new ProviderError("onet", "invalid_response", `missing total/${key}`);
  return { items: j[key] as Json[], total: j.total as number, hasNext: typeof j.next === "string" };
}

export const normaliseOnetAbout = (j: Json): OnetAbout => {
  const db = j.database as Json | undefined, tx = j.taxonomy as Json | undefined;
  if (typeof j.api_version !== "string" || !db?.name) throw new ProviderError("onet", "invalid_response", "about: missing api_version/database");
  return { api_version: j.api_version, database: String(db.name), taxonomy: String(tx?.name ?? "") };
};

export const normaliseOnetSearch = (j: Json) => {
  const p = paged(j, "occupation");
  return { ...p, items: p.items.map((o) => ({ code: String(o.code), title: String(o.title), bright_outlook: !!(o.tags as Json | undefined)?.bright_outlook })) as OnetOccupationHit[] };
};

export function normaliseOnetDetail(code: string, detail: OnetDetail, j: Json): (OnetElement | OnetTask | OnetTechnology)[] {
  if (detail === "tasks") return paged(j, "task").items.map((t) => ({ scheme: "onet_task", occupation_code: code, id: String(t.id), title: String(t.title), importance: num(t.importance), category: typeof t.category === "string" ? t.category : null }));
  if (detail === "technology_skills") return paged(j, "category").items.flatMap((c) => arr(c.example_more).map((e) => ({
    scheme: "onet_technology" as const, occupation_code: code, category_code: Number(c.code), category: String(c.title), example: String(e.title), hot_technology: !!e.hot_technology, in_demand: !!e.in_demand, percentage: num(e.percentage),
  })));
  return paged(j, "element").items.map((e) => ({ scheme: "onet_element", occupation_code: code, detail, id: String(e.id), name: String(e.name), description: typeof e.description === "string" ? e.description : null, importance: num(e.importance) }));
}

export class OnetClient {
  constructor(private http: ProviderHttp, private key = process.env[ONET_KEY_ENV]) {}

  get configured() { return !!this.key; }

  private async get<T>(path: string, q: Record<string, string | number> = {}): Promise<T> {
    if (!this.key) throw new ProviderError("onet", "unconfigured", `set ${ONET_KEY_ENV} (register at https://services.onetcenter.org/developer/signup)`);
    const u = new URL(path, ONET_BASE + "/");
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, String(v));
    return this.http.getJson<T>(u.toString(), { headers: { "X-API-Key": this.key } });
  }

  about() { return this.get<Json>("about/").then(normaliseOnetAbout); }

  async search(keyword: string, max = 20): Promise<OnetOccupationHit[]> {
    const out: OnetOccupationHit[] = [];
    for (let start = 1; out.length < max; start += 20) {
      const r = normaliseOnetSearch(await this.get<Json>("online/search", { keyword, start, end: start + 19 }));
      out.push(...r.items);
      if (!r.hasNext) break;
    }
    return out.slice(0, max);
  }

  async details(code: string, detail: OnetDetail, pageSize = 100) {
    const out: ReturnType<typeof normaliseOnetDetail> = [];
    for (let start = 1; ; start += pageSize) {
      const j = await this.get<Json>(`online/occupations/${encodeURIComponent(code)}/details/${detail}`, detail === "technology_skills" ? { start, end: start + pageSize - 1 } : { start, end: start + pageSize - 1, sort: "importance" });
      out.push(...normaliseOnetDetail(code, detail, j));
      if (typeof j.next !== "string") break;
    }
    return out;
  }
}
