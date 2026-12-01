/**
 * Market-demand model (VERSIONS.demand). Every number is a count over unique, valid,
 * classified postings in a stated scope, so each aggregate can be recomputed from
 * the posting IDs stored with it. The concepts are kept apart, never blended:
 *
 *   frequency          postings mentioning the competency / n          (+ Wilson 95% interval)
 *   requirement        how those mentions split: required / preferred / mentioned only
 *   employer diversity distinct employers among them
 *   relevance (lift)   share in this family / share in all other collected postings
 *   fresher relevance  share among postings with EXPLICIT entry-level evidence (intern, fresher, 0-2 yrs)
 *   freshness          newest supporting posting date and median age at as_of
 *   confidence         sample size, supporting count, match types, text completeness -> level + reasons
 *
 * Scope = family x experience segment x geography (India, or one city) x the postings' window.
 * A share is DISPLAYABLE only when n >= MIN_N; below that the UI shows "insufficient data".
 * priority_weight (legacy gap-engine input) is the documented formula of lib/market/weights.ts,
 * recomputed on the same postings; it is used only to order gaps and is not a demand score.
 */
import crypto from "node:crypto";
import type { CompetencyModel, Pathway } from "@/lib/intel/competency/model";
import { toLegacyTaxonomy } from "@/lib/intel/competency/model";
import { ENTRY_CLASSES } from "@/lib/intel/pipeline/experience";
import type { LicenceTag, PostingRecord } from "@/lib/intel/pipeline/types";
import { VERSIONS } from "@/lib/intel/versions";
import { computeWeights } from "@/lib/market/weights";
import type { SkillWeight } from "@/lib/engine/graph";
import type { StructuredJD } from "@/lib/market/types";

export const THRESHOLDS = { MIN_N: 20, MIN_N_CITY: 20, MIN_SUPPORT_FOR_CONFIDENT: 10, N_LOW: 50, N_MEDIUM: 100, MIN_COOC_BASE: 10, MIN_COOC_PAIR: 5 } as const;
export type Segment = "all" | "entry" | "entry_plausible";
export const SEGMENT_LABEL: Record<Segment, string> = {
  all: "all experience levels",
  entry: "explicit entry level (internship, fresher, 0-2 years)",
  entry_plausible: "no explicit requirement above 2 years (explicit entry level + unstated)",
};

/** Licence tags whose aggregates may be shown in the product. Adzuna only with a licence agreement. */
export const DISPLAYABLE_LICENCES: LicenceTag[] = ["unlicensed_scrape_legacy", "adzuna_licensed", "user_supplied"];

export interface Scope { family: Pathway; segment: Segment; geography: "India" | { city: string } }

export interface CompetencyDemand {
  id: string;
  label: string;
  postings: number;
  share: number;
  ci95: [number, number];
  required: number;
  preferred: number;
  mentioned: number;
  employers: number;
  entry: { postings: number; n: number; share: number | null } | null;
  lift: { value: number | null; rest_share: number; rest_n: number; note: string | null } | null;
  freshness: { newest: string | null; median_age_days: number | null };
  extraction: { high: number; medium: number; context_validated: number; pattern: number };
  confidence: { level: "high" | "medium" | "low" | "insufficient"; reasons: string[] };
  evidence: { posting_id: string; class: string; excerpt: string }[];
  posting_ids: string[];
}

export interface MarketSnapshotV2 {
  id: string;
  schema: "meritly.market_snapshot/2";
  as_of: string;
  scope: { family: Pathway; segment: Segment; segment_label: string; geography: string };
  window: { from: string | null; to: string | null };
  inputs: { batches: string[]; sources: Record<string, number>; licences: Record<string, number>; text_completeness: Record<string, number>; digest: string; posting_ids: string[] };
  versions: Record<string, string>;
  thresholds: typeof THRESHOLDS;
  n: number;
  employers: number;
  displayable: boolean;
  excluded: Record<string, number>;
  experience_mix: Record<string, number>;
  competencies: CompetencyDemand[];
  cooccurrence: { a: string; b: string; both: number; a_postings: number; p_b_given_a: number }[];
  cities: { city: string; n: number; displayable: boolean; top: { id: string; postings: number; share: number }[] }[];
  priority_weights: SkillWeight[];
  notes: string[];
}

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 0];
  const p = k / n, d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)].map((x) => Math.round(x * 1000) / 1000) as [number, number];
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dayDiff = (a: string, b: string) => Math.round((new Date(a).getTime() - new Date(b).getTime()) / 86_400_000);

export const inFamily = (r: PostingRecord, f: Pathway) => r.families.some((x) => x.family === f && x.confidence !== "low");
export const inSegment = (r: PostingRecord, s: Segment) => s === "all" || (s === "entry" ? ENTRY_CLASSES.includes(r.experience.class) : ENTRY_CLASSES.includes(r.experience.class) || r.experience.class === "unknown");
const inIndia = (r: PostingRecord) => !r.quality_flags.includes("non_india_location");
const counted = (r: PostingRecord) => r.skills.filter((s) => s.counted);

export function snapshotId(scope: Scope, asOf: string, records: PostingRecord[], versions: Record<string, string>): string {
  const geo = scope.geography === "India" ? "in" : scope.geography.city.toLowerCase();
  const digest = crypto.createHash("sha256").update(JSON.stringify({ scope, asOf, versions, inputs: records.map((r) => [r.id, r.raw_sha256]) })).digest("hex");
  return `ms2-${scope.family}-${scope.segment}-${geo}-${asOf.slice(0, 10).replace(/-/g, "")}-${digest.slice(0, 10)}`;
}

export function buildSnapshot(all: PostingRecord[], scope: Scope, ctx: { model: CompetencyModel; asOf: string; includeLicences?: LicenceTag[] }): MarketSnapshotV2 {
  const versions = { ...VERSIONS, competency_model: ctx.model.version };
  const label = new Map(ctx.model.competencies.map((c) => [c.id, c.label]));
  const excluded: Record<string, number> = {};
  const bump = (k: string) => (excluded[k] = (excluded[k] ?? 0) + 1);
  const pool: PostingRecord[] = [];
  for (const r of all) {
    if (r.status !== "valid") { bump(r.status); continue; }
    if (ctx.includeLicences && !ctx.includeLicences.includes(r.licence)) { bump(`licence_${r.licence}`); continue; }
    if (!inIndia(r)) { bump("non_india"); continue; }
    pool.push(r);
  }
  const fam = pool.filter((r) => inFamily(r, scope.family));
  for (const r of pool) if (!inFamily(r, scope.family) && r.families.some((x) => x.family === scope.family)) bump("family_low_confidence");
  const geoOk = (r: PostingRecord) => scope.geography === "India" || r.location.city === scope.geography.city;
  const inScope = fam.filter((r) => inSegment(r, scope.segment) && geoOk(r)).sort((a, b) => a.id.localeCompare(b.id));
  const rest = pool.filter((r) => !inFamily(r, scope.family) && inSegment(r, scope.segment) && geoOk(r));
  const entry = inScope.filter((r) => ENTRY_CLASSES.includes(r.experience.class));
  const n = inScope.length;

  const ids = new Set<string>();
  for (const r of inScope) for (const s of counted(r)) ids.add(s.competency_id);
  const competencies: CompetencyDemand[] = [...ids].map((id) => {
    const sup = inScope.filter((r) => counted(r).some((s) => s.competency_id === id));
    const skillOf = (r: PostingRecord) => counted(r).find((s) => s.competency_id === id)!;
    const cls = (c: string) => sup.filter((r) => skillOf(r).class === c).length;
    const restK = rest.filter((r) => counted(r).some((s) => s.competency_id === id)).length;
    const share = n ? sup.length / n : 0;
    const restShare = rest.length ? restK / rest.length : 0;
    const dates = sup.map((r) => r.posted_at).filter((d): d is string => !!d).sort();
    const mentions = sup.flatMap((r) => skillOf(r).mentions);
    const reasons: string[] = [];
    let level: CompetencyDemand["confidence"]["level"] = n < THRESHOLDS.MIN_N ? "insufficient" : n < THRESHOLDS.N_LOW ? "low" : n < THRESHOLDS.N_MEDIUM ? "medium" : "high";
    reasons.push(`n = ${n} postings in scope`);
    const cap = (l: "low" | "medium", why: string) => { const order = ["insufficient", "low", "medium", "high"]; if (order.indexOf(level) > order.indexOf(l)) level = l; reasons.push(why); };
    if (sup.length < THRESHOLDS.MIN_SUPPORT_FOR_CONFIDENT) cap("low", `only ${sup.length} supporting postings`);
    const indirect = mentions.filter((m) => m.validation !== "unambiguous").length;
    if (mentions.length && indirect / mentions.length > 0.5) cap("medium", "most mentions come from patterns or context-validated ambiguous aliases");
    const snip = sup.filter((r) => r.text.completeness === "snippet").length;
    if (sup.length && snip / sup.length > 0.5) cap("medium", "most supporting postings are 500-character snippets");
    if (sup.some((r) => r.licence === "unlicensed_scrape_legacy")) reasons.push("includes legacy scraped postings (licence not cleared)");
    return {
      id, label: label.get(id) ?? id,
      postings: sup.length, share: r3(share), ci95: wilson(sup.length, n),
      required: cls("required"), preferred: cls("preferred"), mentioned: cls("mentioned"),
      employers: new Set(sup.map((r) => r.company_norm || r.id)).size,
      entry: scope.segment === "all" ? { postings: entry.filter((r) => counted(r).some((s) => s.competency_id === id)).length, n: entry.length, share: entry.length >= THRESHOLDS.MIN_N ? r3(entry.filter((r) => counted(r).some((s) => s.competency_id === id)).length / entry.length) : null } : null,
      lift: rest.length >= THRESHOLDS.MIN_N ? { value: restShare > 0 ? Math.round((share / restShare) * 10) / 10 : null, rest_share: r3(restShare), rest_n: rest.length, note: restShare === 0 ? "not seen in other collected postings" : null } : null,
      freshness: { newest: dates.at(-1) ?? null, median_age_days: median(dates.map((d) => dayDiff(ctx.asOf, d))) },
      extraction: { high: sup.filter((r) => skillOf(r).confidence === "high").length, medium: sup.filter((r) => skillOf(r).confidence === "medium").length, context_validated: mentions.filter((m) => m.validation === "context_validated").length, pattern: mentions.filter((m) => m.validation === "pattern").length },
      confidence: { level, reasons },
      evidence: sup.slice(0, 5).map((r) => ({ posting_id: r.id, class: skillOf(r).class, excerpt: skillOf(r).mentions[0]?.excerpt ?? "" })),
      posting_ids: sup.map((r) => r.id),
    };
  }).sort((a, b) => b.postings - a.postings || a.id.localeCompare(b.id));

  const cooccurrence: MarketSnapshotV2["cooccurrence"] = [];
  for (const a of competencies.filter((c) => c.postings >= THRESHOLDS.MIN_COOC_BASE)) {
    const aSet = new Set(a.posting_ids);
    const pairs = competencies.filter((b) => b.id !== a.id).map((b) => ({ b, both: b.posting_ids.filter((x) => aSet.has(x)).length }))
      .filter((x) => x.both >= THRESHOLDS.MIN_COOC_PAIR).sort((x, y) => y.both - x.both || x.b.id.localeCompare(y.b.id)).slice(0, 3);
    for (const { b, both } of pairs) cooccurrence.push({ a: a.id, b: b.id, both, a_postings: a.postings, p_b_given_a: r3(both / a.postings) });
  }

  const cityCounts = new Map<string, PostingRecord[]>();
  if (scope.geography === "India") for (const r of inScope) if (r.location.city) cityCounts.set(r.location.city, [...(cityCounts.get(r.location.city) ?? []), r]);
  const cities = [...cityCounts.entries()].map(([city, rs]) => {
    const displayable = rs.length >= THRESHOLDS.MIN_N_CITY;
    const top = displayable ? competencies.map((c) => ({ id: c.id, postings: rs.filter((r) => c.posting_ids.includes(r.id)).length })).map((x) => ({ ...x, share: r3(x.postings / rs.length) })).sort((a, b) => b.postings - a.postings).slice(0, 10) : [];
    return { city, n: rs.length, displayable, top };
  }).sort((a, b) => b.n - a.n || a.city.localeCompare(b.city));

  const tax = toLegacyTaxonomy(ctx.model);
  const legacyRows = inScope.map((r) => {
    const cs = counted(r);
    return { id: r.id, posted_at: r.posted_at, retrieved_at: r.retrieved_at, mapped: { required: cs.filter((s) => s.class === "required").map((s) => s.competency_id), preferred: cs.filter((s) => s.class === "preferred").map((s) => s.competency_id), mentioned: cs.filter((s) => s.class === "mentioned").map((s) => s.competency_id), assessed: [] } };
  }) as unknown as StructuredJD[];
  const priority_weights = computeWeights(legacyRows, tax, new Date(ctx.asOf));

  const dates = inScope.map((r) => r.posted_at).filter((d): d is string => !!d).sort();
  const tally = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
  const notes: string[] = [
    "Counts describe the postings collected for this snapshot only, not the Indian job market as a whole.",
    `Posting counts are unique postings after de-duplication; ${excluded.duplicate ?? 0} duplicates were excluded.`,
  ];
  if (n < THRESHOLDS.MIN_N) notes.push(`Insufficient data: n = ${n} is below the minimum of ${THRESHOLDS.MIN_N} for showing shares.`);
  return {
    id: snapshotId(scope, ctx.asOf, inScope, versions),
    schema: "meritly.market_snapshot/2",
    as_of: ctx.asOf,
    scope: { family: scope.family, segment: scope.segment, segment_label: SEGMENT_LABEL[scope.segment], geography: scope.geography === "India" ? "India" : scope.geography.city },
    window: { from: dates[0] ?? null, to: dates.at(-1) ?? null },
    inputs: {
      batches: [...new Set(inScope.flatMap((r) => r.batch_ids))].sort(),
      sources: tally(inScope.map((r) => r.source)), licences: tally(inScope.map((r) => r.licence)), text_completeness: tally(inScope.map((r) => r.text.completeness)),
      digest: crypto.createHash("sha256").update(inScope.map((r) => `${r.id}:${r.raw_sha256}`).join("\n")).digest("hex"),
      posting_ids: inScope.map((r) => r.id),
    },
    versions,
    thresholds: THRESHOLDS,
    n,
    employers: new Set(inScope.map((r) => r.company_norm || r.id)).size,
    displayable: n >= THRESHOLDS.MIN_N,
    excluded,
    experience_mix: tally(inScope.map((r) => r.experience.class)),
    competencies,
    cooccurrence,
    cities,
    priority_weights,
    notes,
  };
}

/** Is a's share different from b's beyond sampling noise? (non-overlapping 95% intervals) */
export function compareShares(a: CompetencyDemand, b: CompetencyDemand): "higher" | "lower" | "similar" {
  if (a.ci95[0] > b.ci95[1]) return "higher";
  if (a.ci95[1] < b.ci95[0]) return "lower";
  return "similar";
}

export interface ShareChange { id: string; label: string; before: number; after: number; delta_pp: number; significant: boolean }

/** Change between two snapshots of the same scope, in percentage points. */
export function diffSnapshotsV2(prev: MarketSnapshotV2, next: MarketSnapshotV2, minPp = 5): { from: string; to: string; new_postings: number; changes: ShareChange[]; comparable: boolean; reason: string | null } {
  const comparable = prev.scope.family === next.scope.family && prev.scope.segment === next.scope.segment && prev.scope.geography === next.scope.geography && prev.versions.extractor === next.versions.extractor && prev.versions.competency_model === next.versions.competency_model;
  const before = new Map(prev.competencies.map((c) => [c.id, c]));
  const prevIds = new Set(prev.inputs.posting_ids);
  const nextIds = new Set(next.inputs.posting_ids);
  const changes = next.competencies.map((c) => {
    const b = before.get(c.id);
    const bShare = b?.share ?? 0;
    const sig = b ? c.ci95[0] > b.ci95[1] || c.ci95[1] < b.ci95[0] : c.ci95[0] > 0;
    return { id: c.id, label: c.label, before: bShare, after: c.share, delta_pp: Math.round((c.share - bShare) * 1000) / 10, significant: sig };
  }).filter((c) => Math.abs(c.delta_pp) >= minPp).sort((a, b) => Math.abs(b.delta_pp) - Math.abs(a.delta_pp));
  return { from: prev.id, to: next.id, new_postings: [...nextIds].filter((x) => !prevIds.has(x)).length, changes, comparable, reason: comparable ? null : "different scope, extractor or competency-model version: shares are not comparable" };
}
