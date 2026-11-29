/**
 * Ingest helpers (4.3): role classification, fresher-level filter, de-duplication.
 * Deterministic and unit-tested.
 */
import type { RawPosting, RoleOrOther } from "./types";

const SENIOR_TITLE = /\b(senior|sr\.?|lead|principal|staff|manager|head|director|architect|vp|vice president|chief|expert|specialist ii|iii|iv)\b/i;

/** Minimum years of experience stated in the text, or null when none is stated. */
export function experienceMinYears(text: string): number | null {
  const t = text.replace(/–|—/g, "-");
  const re = /(\d{1,2})(?:\.\d)?\s*(?:\+|plus)?\s*(?:-|to)?\s*(\d{1,2})?\s*\+?\s*(?:years?|yrs?)(?:'|’)?\s*(?:of\s+)?(?:[a-z/&,\s-]{0,40}?)?(?:experience|exp\b)/gi;
  let best: number | null = null;
  for (const m of t.matchAll(re)) {
    const lo = Number(m[1]);
    if (lo > 25) continue;
    best = best === null ? lo : Math.min(best, lo);
  }
  const re2 = /(?:experience|exp)\s*(?:of|:)?\s*(\d{1,2})\s*(?:-|to)?\s*(\d{1,2})?\s*\+?\s*(?:years?|yrs?)/gi;
  for (const m of t.matchAll(re2)) {
    const lo = Number(m[1]);
    if (lo > 25) continue;
    best = best === null ? lo : Math.min(best, lo);
  }
  return best;
}

/** Fresher-level = not a senior title and no experience requirement above 2 years. */
export function isFresherLevel(p: Pick<RawPosting, "title" | "description_text">): { ok: boolean; reason: string | null } {
  if (SENIOR_TITLE.test(p.title)) return { ok: false, reason: "senior title" };
  const yrs = experienceMinYears(p.description_text);
  if (yrs !== null && yrs > 2) return { ok: false, reason: `requires ${yrs}+ years` };
  return { ok: true, reason: null };
}

const ROLE_RULES: [RoleOrOther, RegExp][] = [
  ["ml_engineer", /\b(machine learning|ml\b|ai\/ml|ml\/ai|ai engineer|artificial intelligence|deep learning|data scien|computer vision|nlp|gen ?ai|llm|mlops)\b/i],
  ["data_analyst", /\b(data analy|business analy|analytics|bi (developer|analyst)|business intelligence|mis (analyst|executive)|reporting analyst|insights analyst|power bi|sql analyst|data associate)/i],
  ["frontend_fullstack", /\b(front[\s-]?end|full[\s-]?stack|react|angular|vue|ui developer|web developer|mern|mean stack)\b/i],
  ["backend_dev", /\b(back[\s-]?end|java developer|node(\.?js)? developer|python developer|golang|api developer|spring|\.net developer|php developer|software engineer|software developer|sde)\b/i],
];

export function classifyRole(title: string, roleHint?: string): RoleOrOther {
  for (const [role, re] of ROLE_RULES) if (re.test(title)) {
    // Generic "software engineer" titles go to the query's role when one was given.
    if (role === "backend_dev" && /software (engineer|developer)|sde/i.test(title) && roleHint && roleHint !== "backend_dev" && roleHint !== "data_analyst") return roleHint as RoleOrOther;
    return role;
  }
  return "other";
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#. ]+/g, " ").replace(/\s+/g, " ").trim();

export function shingles(text: string, k = 5): Set<string> {
  const w = norm(text).split(" ");
  const out = new Set<string>();
  for (let i = 0; i + k <= w.length; i++) out.add(w.slice(i, i + k).join(" "));
  if (!out.size && w.length) out.add(w.join(" "));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

export const NEAR_DUP_THRESHOLD = 0.85;

/** De-duplicate by source_job_id, then near-duplicates (title + company + description shingles, Jaccard >= 0.85). */
export function dedupe<T extends RawPosting>(postings: T[]): { kept: T[]; dropped: { id: string; dupOf: string; reason: string }[] } {
  const byId = new Map<string, T>();
  const dropped: { id: string; dupOf: string; reason: string }[] = [];
  for (const p of postings) {
    const key = `${p.source}:${p.source_job_id}`;
    if (byId.has(key)) dropped.push({ id: key, dupOf: key, reason: "same source_job_id" });
    else byId.set(key, p);
  }
  const kept: T[] = [];
  const sigs: Set<string>[] = [];
  for (const p of byId.values()) {
    const sig = shingles(`${p.title} ${p.company} ${p.description_text}`);
    const j = sigs.findIndex((s) => jaccard(s, sig) >= NEAR_DUP_THRESHOLD);
    if (j >= 0) dropped.push({ id: `${p.source}:${p.source_job_id}`, dupOf: `${kept[j].source}:${kept[j].source_job_id}`, reason: "near-duplicate" });
    else (kept.push(p), sigs.push(sig));
  }
  return { kept, dropped };
}

/** Company/intro blurbs that are not day-to-day responsibilities. */
export const isBlurb = (s: string) => /\b(looking for|join (?:our|us|the)|we are (?:a|an|hiring|seeking)|is (?:a|an|one of)|opportunity for|about (?:us|the)|our (?:client|company|mission)|leading provider|we're hiring|you will be part of)\b/i.test(s);
