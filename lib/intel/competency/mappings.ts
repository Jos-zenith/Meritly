/**
 * External taxonomy mappings (data/competency/mappings.json).
 *
 * Relations follow SKOS mapping properties: exact | close | broad | narrow | related.
 * The proposal generator NEVER emits "exact": a similar or identical label in ESCO is
 * evidence for "close" at most, and equivalence needs a person. Every row carries method,
 * confidence (0-1), evidence and status:
 *   proposed  generated, unreviewed; shown only as "proposed" (never as fact)
 *   accepted  a reviewer agreed (scripts/intel/review.ts records who and when)
 *   rejected  a reviewer disagreed; kept so the generator does not propose it again
 * Rows are never deleted or edited in place: a correction adds a row with `supersedes`.
 */
import type { CompetencyModel } from "./model";

export type Relation = "exact" | "close" | "broad" | "narrow" | "related";
export type Scheme = "esco_skill" | "esco_occupation" | "isco08" | "nco2015" | "onet_soc";

export interface Mapping {
  id: string;
  subject_type: "competency" | "pathway";
  subject_id: string;
  scheme: Scheme;
  target_id: string;
  target_label: string;
  target_version: string;
  relation: Relation;
  confidence: number;
  method: "lexical_label" | "lexical_alias" | "search_rank" | "curated_selection" | "via_esco_occupation" | "documented_code_alignment";
  evidence: string;
  status: "proposed" | "accepted" | "rejected";
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  supersedes: string | null;
}

export interface MappingFile { schema: "meritly.mappings/1"; notes: string; mappings: Mapping[] }

export const mappingId = (m: Pick<Mapping, "subject_type" | "subject_id" | "scheme" | "target_id">) => `${m.subject_type}:${m.subject_id}->${m.scheme}:${m.target_id}`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
const tokens = (s: string) => new Set(norm(s).split(" ").filter((t) => t.length > 1));
function jaccard(a: Set<string>, b: Set<string>) {
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return a.size + b.size - i ? i / (a.size + b.size - i) : 0;
}

export interface EscoSkillLite { uri: string; label: string; alt_labels: string[]; skill_type: string }

/**
 * Score an ESCO skill as a mapping target for a competency. Returns null when the evidence is
 * too weak to propose anything. Ambiguous aliases never count as label evidence.
 */
export function scoreSkillCandidate(c: CompetencyModel["competencies"][number], s: EscoSkillLite, searchRank: number): Pick<Mapping, "relation" | "confidence" | "method" | "evidence"> | null {
  const label = norm(c.label);
  const usable = c.aliases.filter((a) => a.kind !== "pattern" && !a.ambiguous);
  const aliases = usable.map((a) => norm(a.text));
  const pref = norm(s.label);
  const alts = s.alt_labels.map(norm);
  if (pref === label) return { relation: "close", confidence: 0.8, method: "lexical_label", evidence: `ESCO preferred label "${s.label}" equals the competency label` };
  const aliasHit = usable.find((a) => norm(a.text) === pref);
  if (aliasHit) {
    // A specific technology (MySQL under "SQL querying") is narrower than the competency.
    if (aliasHit.kind === "technology") return { relation: "narrow", confidence: 0.6, method: "lexical_alias", evidence: `ESCO preferred label "${s.label}" equals a Meritly technology alias (narrower than the competency)` };
    return { relation: "close", confidence: 0.7, method: "lexical_alias", evidence: `ESCO preferred label "${s.label}" equals a Meritly alias` };
  }
  // An ESCO alternative label can name a narrower or neighbouring concept: never more than "related".
  const altHit = alts.find((a) => a === label || aliases.includes(a));
  if (altHit) return { relation: "related", confidence: 0.5, method: "lexical_alias", evidence: `ESCO alternative label "${altHit}" equals a Meritly label/alias` };
  const j = Math.max(jaccard(tokens(c.label), tokens(s.label)), ...aliases.map((a) => jaccard(tokens(a), tokens(s.label))));
  if (searchRank === 0 && j >= 0.5) return { relation: "related", confidence: 0.4, method: "search_rank", evidence: `top ESCO search hit; label token overlap ${j.toFixed(2)}` };
  return null;
}

/**
 * Merge freshly generated proposals into the existing file. Reviewed rows (accepted/rejected)
 * are kept untouched and block re-proposal of the same pair; unreviewed proposals are replaced.
 */
export function mergeProposals(existing: Mapping[], proposals: Mapping[]): Mapping[] {
  const reviewed = existing.filter((m) => m.status !== "proposed");
  const blocked = new Set(reviewed.map(mappingId));
  const prevProposed = new Map(existing.filter((m) => m.status === "proposed").map((m) => [mappingId(m), m]));
  const fresh = proposals.filter((p) => !blocked.has(mappingId(p))).map((p) => {
    const old = prevProposed.get(mappingId(p));
    return old && old.relation === p.relation && old.confidence === p.confidence && old.evidence === p.evidence ? old : p;
  });
  return [...reviewed, ...fresh].sort((a, b) => a.subject_type.localeCompare(b.subject_type) || a.subject_id.localeCompare(b.subject_id) || a.scheme.localeCompare(b.scheme) || b.confidence - a.confidence || a.target_id.localeCompare(b.target_id));
}

/** Record a review decision as an immutable new row superseding the reviewed one. */
export function review(file: MappingFile, id: string, decision: "accepted" | "rejected", reviewer: string, note: string | null, at: string, relation?: Relation): MappingFile {
  const target = file.mappings.find((m) => mappingId(m) === id && m.status === "proposed");
  if (!target) throw new Error(`no proposed mapping ${id}`);
  if (!reviewer.trim()) throw new Error("reviewer is required");
  const row: Mapping = { ...target, relation: relation ?? target.relation, status: decision, reviewed_by: reviewer, reviewed_at: at, review_note: note, supersedes: `${id}@proposed@${target.created_at}` };
  return { ...file, mappings: [...file.mappings.filter((m) => m !== target), row] };
}
