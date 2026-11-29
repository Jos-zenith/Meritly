/**
 * Turns a market snapshot (skill weights per role) into competency nodes using the taxonomy.
 * Pure: no I/O. Taxonomy is passed in.
 */
import type { Band, CompetencyNode } from "./types";

export interface TaxonomySkill {
  id: string;
  label: string;
  aliases: string[];
  prerequisites: string[];
  competencies?: { id: string; label: string; share: number }[];
}
export interface Taxonomy { version: string; skills: TaxonomySkill[] }

export interface SkillWeight {
  skill: string;
  label: string;
  /** 0-100 */
  weight: number;
  band: Band;
  support: number;
  jd_ids: string[];
  required_count: number;
  preferred_count: number;
}

export const band = (w: number): Band => (w >= 60 ? "High" : w >= 30 ? "Medium" : "Low");

/** Competencies that Meritly can grade today (Data Analyst pathway). */
export const ASSESSABLE = new Set([
  "sql.joins", "sql.aggregation", "sql.aggregation_grain", "sql.null_handling", "sql.window_functions",
  "data_cleaning.dedup", "data_validation", "business_logic.filters", "communication.stakeholder", "problem_framing",
]);

/**
 * Expand skill weights into competency nodes. Skills with assessable
 * sub-competencies are split (weight x share); others stay as one node.
 * `minWeight` hides the long tail of rarely-mentioned skills.
 */
export function competencyNodes(weights: SkillWeight[], taxonomy: Taxonomy, opts: { minWeight?: number; max?: number } = {}): CompetencyNode[] {
  const minWeight = opts.minWeight ?? 8;
  const bySkill = new Map(taxonomy.skills.map((s) => [s.id, s]));
  const nodes: CompetencyNode[] = [];
  for (const w of [...weights].sort((a, b) => b.weight - a.weight)) {
    if (w.weight < minWeight) continue;
    const s = bySkill.get(w.skill);
    const comps = s?.competencies ?? [];
    if (comps.length) {
      for (const c of comps) {
        const weight = Math.round(w.weight * c.share);
        nodes.push({ id: c.id, label: c.label, skill: w.skill, skill_label: w.label, weight, band: band(weight), support: w.support, assessable: ASSESSABLE.has(c.id), share: c.share });
      }
    } else {
      nodes.push({ id: w.skill, label: w.label, skill: w.skill, skill_label: w.label, weight: Math.round(w.weight), band: band(w.weight), support: w.support, assessable: false, share: 1 });
    }
  }
  const sorted = nodes.sort((a, b) => b.weight - a.weight);
  return opts.max ? sorted.slice(0, opts.max) : sorted;
}

/** Map a competency (or skill) id to its parent skill id. */
export function skillOf(id: string, taxonomy: Taxonomy): string {
  for (const s of taxonomy.skills) if (s.id === id || s.competencies?.some((c) => c.id === id)) return s.id;
  return id;
}

/** Competencies implied by a claimed canonical skill (for the L0 "claimed" marker only). */
export function claimedCompetencies(claimedSkills: string[], taxonomy: Taxonomy): string[] {
  const out: string[] = [];
  for (const s of taxonomy.skills) if (claimedSkills.includes(s.id)) out.push(s.id, ...(s.competencies ?? []).map((c) => c.id));
  return out;
}
