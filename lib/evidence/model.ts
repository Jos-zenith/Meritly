/**
 * Persona 06 domain model: proficiency definitions, assessment-to-competency level caps, freshness
 * classes and curated pathway requirements, loaded from data/competency/{proficiency,pathways}.json
 * and validated against the canonical competency model (Persona 02) and the assessment registry
 * (Persona 04). Pure: no I/O beyond the static JSON imports.
 */
import proficiencyJson from "@/data/competency/proficiency.json";
import pathwaysJson from "@/data/competency/pathways.json";
import modelJson from "@/data/competency/model.json";
import { ASSESSMENTS } from "@/lib/assessment/registry";

export type Level = 0 | 1 | 2 | 3;
export type Criticality = "critical" | "important" | "supporting";
export type FreshnessClass = "fundamental" | "practice" | "tooling" | "fast_moving";

export interface AssessmentCap { assessment: string; task_ids: string[]; difficulty: "foundation" | "intermediate" | "advanced"; competencies: Record<string, number>; rationale: string }
export interface CompetencyDef { freshness: FreshnessClass; behaviours: string[]; levels: Record<"1" | "2" | "3", string> }
export interface Proficiency {
  framework: string; version: string;
  levels: Record<string, { name: string; meaning: string }>;
  level_rules: { difficulty_caps: Record<string, number> };
  freshness_classes: Record<FreshnessClass, { reassess_after_days: number; rationale: string }>;
  evidence_sources: Record<string, { kind: "deterministic_assessment" | "ai_assessed" | "badge" | "self_declared"; authoritative: boolean; validation: string }>;
  assessment_caps: AssessmentCap[];
  /** assessment versions whose evidence no longer satisfies current requirements, e.g. "da.quickkart.revenue@1.0.0" */
  obsolete_versions?: { version: string; reason: string }[];
  competencies: Record<string, CompetencyDef>;
}
export interface Requirement { competency: string; target_level: Level; criticality: Criticality; rationale: string }
export interface PathwayDef { label: string; status: "active" | "pilot"; market_family: string; requirements: Requirement[] }
export interface Pathways { version: string; readiness_rules: { version: string; important_met_fraction_for_meets: number; claim: string; states: { id: string; rule: string }[] }; pathways: Record<string, PathwayDef> }

export const PROFICIENCY = proficiencyJson as unknown as Proficiency;
export const PATHWAYS = pathwaysJson as unknown as Pathways;
const MODEL = modelJson as unknown as { version: string; competencies: { id: string; label: string; prerequisites?: string[]; sub_competencies?: { id: string; label: string }[] }[] };

export const COMPETENCY_MODEL_VERSION = MODEL.version;
export const EVALUATION_VERSION = "evaluation@1";

const LABELS = new Map<string, string>();
const PARENT = new Map<string, string>();
const PREREQS = new Map<string, string[]>();
for (const c of MODEL.competencies) {
  LABELS.set(c.id, c.label);
  PREREQS.set(c.id, c.prerequisites ?? []);
  for (const s of c.sub_competencies ?? []) { LABELS.set(s.id, s.label); if (s.id !== c.id) PARENT.set(s.id, c.id); }
}
export const CANONICAL_IDS = new Set(LABELS.keys());
export const competencyLabel = (id: string) => LABELS.get(id) ?? id;
export const parentOf = (id: string) => PARENT.get(id) ?? id;
export const prerequisitesOf = (id: string) => PREREQS.get(id) ?? [];

/** Cap entry for an assessment id, a legacy task id, or null. */
export function capEntry(assessmentOrTask: string | null | undefined): AssessmentCap | null {
  if (!assessmentOrTask) return null;
  return PROFICIENCY.assessment_caps.find((a) => a.assessment === assessmentOrTask || a.task_ids.includes(assessmentOrTask)) ?? null;
}

/** Highest level an assessment can evidence for a competency (0 when it does not test it). */
export function capFor(assessmentOrTask: string | null | undefined, competency: string): number {
  const e = capEntry(assessmentOrTask);
  if (!e) return 0;
  const c = e.competencies[competency];
  return c === undefined ? 0 : Math.min(c, PROFICIENCY.level_rules.difficulty_caps[e.difficulty] ?? 0);
}

/** Highest level any current assessment can evidence for a competency, and which ones. */
export function assessableMax(competency: string): { level: number; assessments: AssessmentCap[] } {
  const hits = PROFICIENCY.assessment_caps.filter((a) => capFor(a.assessment, competency) > 0);
  return { level: Math.max(0, ...hits.map((a) => capFor(a.assessment, competency))), assessments: hits };
}

export const isObsoleteVersion = (assessmentId: string | null | undefined, version: string | null | undefined) =>
  !!assessmentId && !!version && (PROFICIENCY.obsolete_versions ?? []).some((o) => o.version === `${assessmentId}@${version}`);

/** Static validation of the Persona 06 model; returns problems (empty = valid). */
export function validateEvidenceModel(): string[] {
  const p: string[] = [];
  const known = new Set(ASSESSMENTS.map((a) => a.assessment_id));
  for (const [id] of Object.entries(PROFICIENCY.competencies)) if (!CANONICAL_IDS.has(id)) p.push(`proficiency: ${id} is not a canonical competency`);
  for (const a of PROFICIENCY.assessment_caps) {
    if (!known.has(a.assessment) && !a.task_ids.length) p.push(`cap: unknown assessment ${a.assessment}`);
    if (!(a.difficulty in PROFICIENCY.level_rules.difficulty_caps)) p.push(`cap: ${a.assessment} has unknown difficulty ${a.difficulty}`);
    const reg = ASSESSMENTS.find((x) => x.assessment_id === a.assessment);
    if (reg && reg.difficulty !== a.difficulty) p.push(`cap: ${a.assessment} difficulty ${a.difficulty} disagrees with the registry (${reg.difficulty})`);
    for (const [c, lvl] of Object.entries(a.competencies)) {
      if (!CANONICAL_IDS.has(c)) p.push(`cap: ${a.assessment} maps unknown competency ${c}`);
      if (!PROFICIENCY.competencies[c]) p.push(`cap: ${a.assessment} maps ${c}, which has no proficiency definition`);
      if (lvl < 1 || lvl > 2) p.push(`cap: ${a.assessment} → ${c} level ${lvl} outside 1-2 (L3 needs a viva)`);
      if (reg && !reg.competencies.includes(c)) p.push(`cap: ${a.assessment} maps ${c} but the assessment does not test it`);
    }
    if (reg) for (const c of reg.competencies) if (!(c in a.competencies)) p.push(`cap: ${a.assessment} tests ${c} but has no cap for it`);
  }
  for (const [pid, pw] of Object.entries(PATHWAYS.pathways)) {
    const seen = new Set<string>();
    for (const r of pw.requirements) {
      if (!CANONICAL_IDS.has(r.competency)) p.push(`pathway ${pid}: unknown competency ${r.competency}`);
      if (!PROFICIENCY.competencies[r.competency]) p.push(`pathway ${pid}: ${r.competency} has no proficiency definition`);
      if (seen.has(r.competency)) p.push(`pathway ${pid}: duplicate requirement ${r.competency}`);
      seen.add(r.competency);
      if (r.criticality === "critical" && assessableMax(r.competency).level < r.target_level) p.push(`pathway ${pid}: critical requirement ${r.competency} cannot be evidenced at L${r.target_level} by any assessment`);
    }
    if (pw.status === "active" && !pw.requirements.some((r) => r.criticality === "critical")) p.push(`pathway ${pid}: active pathway without critical requirements`);
  }
  return p;
}
