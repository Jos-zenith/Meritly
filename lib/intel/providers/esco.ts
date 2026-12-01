/**
 * ESCO web service adapter (https://ec.europa.eu/esco/api), verified live on 30 Nov 2026.
 *
 *   GET /search?text&type=occupation|skill&language&limit&offset&selectedVersion
 *       -> { total, offset, limit, _links.next, _embedded.results[] }   (offset = page index)
 *   GET /resource/occupation?uri&language&selectedVersion
 *       -> { uri, preferredLabel{lang}, alternativeLabel{lang:[]}, description{lang:{literal}}, code,
 *            _links.{broaderIscoGroup[], hasEssentialSkill[], hasOptionalSkill[]} }
 *   GET /resource/skill?uri&language&selectedVersion
 *       -> { uri, preferredLabel, alternativeLabel, description, _links.{hasSkillType[], broaderSkill[]} }
 *
 * No authentication. An unknown selectedVersion returns HTTP 500
 * ("Invalid ESCO version"). Without selectedVersion the service answers with its
 * DEFAULT version (v1.0.9 on 30 Nov 2026, not the latest), so the version is always pinned.
 * ESCO is a reference taxonomy (EU): never a measure of Indian hiring demand.
 */
import { ProviderError, ProviderHttp } from "./http";

export const ESCO_BASE = "https://ec.europa.eu/esco/api";
export const ESCO_VERSION = "v1.2.1";

export interface EscoRef { uri: string; title: string; skillType?: string; code?: string }

export interface EscoOccupation {
  scheme: "esco_occupation";
  uri: string;
  code: string | null;
  label: string;
  alt_labels: string[];
  description: string | null;
  isco_groups: { uri: string; code: string | null; title: string }[];
  essential_skills: EscoRef[];
  optional_skills: EscoRef[];
  version: string;
  retrieved_at: string;
  source_url: string;
}

export interface EscoSkill {
  scheme: "esco_skill";
  uri: string;
  label: string;
  alt_labels: string[];
  description: string | null;
  skill_type: "skill" | "knowledge" | "other";
  broader: { uri: string; title: string }[];
  version: string;
  retrieved_at: string;
  source_url: string;
}

export interface EscoSearchHit { uri: string; title: string; class: string; code: string | null; isco_groups: string[]; search_hit: string | null }

type Json = Record<string, unknown>;
const str = (x: unknown) => (typeof x === "string" ? x : null);
const lang = (x: unknown, l = "en") => (x && typeof x === "object" ? str((x as Json)[l]) : null);
const refs = (x: unknown): EscoRef[] => (Array.isArray(x) ? x : []).map((r: Json) => ({ uri: String(r.uri), title: String(r.title ?? ""), ...(r.skillType ? { skillType: String(r.skillType).split("/").pop() } : {}), ...(r.code ? { code: String(r.code) } : {}) }));

function need(j: Json, provider: string, what: string) {
  if (typeof j.uri !== "string" || !j.preferredLabel) throw new ProviderError(provider, "invalid_response", `${what}: missing uri/preferredLabel`);
}

export function normaliseEscoOccupation(j: Json, version: string, retrievedAt: string, sourceUrl: string): EscoOccupation {
  need(j, "esco", "occupation");
  const links = (j._links ?? {}) as Json;
  const desc = (j.description as Json | undefined)?.en as Json | undefined;
  return {
    scheme: "esco_occupation",
    uri: String(j.uri),
    code: str(j.code),
    label: lang(j.preferredLabel) ?? String(j.title ?? ""),
    alt_labels: (((j.alternativeLabel as Json | undefined)?.en as string[] | undefined) ?? []).slice().sort(),
    description: str(desc?.literal),
    isco_groups: refs(links.broaderIscoGroup).map((r) => ({ uri: r.uri, code: r.code ?? r.uri.match(/C(\d+)$/)?.[1] ?? null, title: r.title })),
    essential_skills: refs(links.hasEssentialSkill).sort((a, b) => a.uri.localeCompare(b.uri)),
    optional_skills: refs(links.hasOptionalSkill).sort((a, b) => a.uri.localeCompare(b.uri)),
    version,
    retrieved_at: retrievedAt,
    source_url: sourceUrl,
  };
}

export function normaliseEscoSkill(j: Json, version: string, retrievedAt: string, sourceUrl: string): EscoSkill {
  need(j, "esco", "skill");
  const links = (j._links ?? {}) as Json;
  const t = refs(links.hasSkillType)[0]?.uri.split("/").pop();
  const desc = (j.description as Json | undefined)?.en as Json | undefined;
  return {
    scheme: "esco_skill",
    uri: String(j.uri),
    label: lang(j.preferredLabel) ?? String(j.title ?? ""),
    alt_labels: (((j.alternativeLabel as Json | undefined)?.en as string[] | undefined) ?? []).slice().sort(),
    description: str(desc?.literal),
    skill_type: t === "skill" || t === "knowledge" ? t : "other",
    broader: refs(links.broaderSkill).map((r) => ({ uri: r.uri, title: r.title })),
    version,
    retrieved_at: retrievedAt,
    source_url: sourceUrl,
  };
}

export function normaliseEscoSearch(j: Json): { total: number; hits: EscoSearchHit[]; hasNext: boolean } {
  if (typeof j.total !== "number") throw new ProviderError("esco", "invalid_response", "search: missing total");
  const results = (((j._embedded as Json | undefined)?.results as Json[] | undefined) ?? []);
  return {
    total: j.total,
    hits: results.map((r) => ({ uri: String(r.uri), title: String(r.title ?? ""), class: String(r.className ?? ""), code: str(r.code), isco_groups: ((r.broaderIscoGroup as string[] | undefined) ?? []).map((u) => u.split("/").pop()!.replace(/^C/, "")), search_hit: str(r.searchHit) })),
    hasNext: !!((j._links as Json | undefined)?.next),
  };
}

export class EscoClient {
  constructor(private http: ProviderHttp, private version = ESCO_VERSION, private now: () => string = () => new Date().toISOString()) {}

  private url(p: string, q: Record<string, string | number>) {
    const u = new URL(`${ESCO_BASE}${p}`);
    for (const [k, v] of Object.entries({ ...q, language: "en", selectedVersion: this.version })) u.searchParams.set(k, String(v));
    return u.toString();
  }

  /** Paginated search: follows pages (offset = page index) until `max` hits or no next page. */
  async search(text: string, type: "occupation" | "skill", max = 20, pageSize = 20): Promise<{ total: number; hits: EscoSearchHit[] }> {
    const hits: EscoSearchHit[] = [];
    let total = 0;
    for (let page = 0; hits.length < max; page++) {
      const r = normaliseEscoSearch(await this.http.getJson<Json>(this.url("/search", { text, type, limit: pageSize, offset: page })));
      total = r.total;
      hits.push(...r.hits);
      if (!r.hasNext || !r.hits.length) break;
    }
    return { total, hits: hits.slice(0, max) };
  }

  async occupation(uri: string): Promise<EscoOccupation> {
    const u = this.url("/resource/occupation", { uri });
    return normaliseEscoOccupation(await this.http.getJson<Json>(u), this.version, this.now(), u);
  }

  async skill(uri: string): Promise<EscoSkill> {
    const u = this.url("/resource/skill", { uri });
    return normaliseEscoSkill(await this.http.getJson<Json>(u), this.version, this.now(), u);
  }
}
