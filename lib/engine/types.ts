export type Level = 0 | 1 | 2 | 3;
export type Outcome = "claimed" | "passed" | "failed" | "verified";
export type Confidence = "high" | "medium" | "low";
export type SourceKind = "claim" | "quiz" | "sql" | "writing" | "audit" | "viva" | "project" | "code";

/** One append-only evidence ledger row. */
export interface EvidenceRow {
  id: string;
  user_id: string;
  competency: string;
  /** 0 claimed, 1 recalled, 2 applied, 3 defended. AI-verified is a separate flag, never a level. */
  level: Level;
  outcome: Outcome;
  ai_verified: boolean;
  source_submission: string | null;
  source_kind: SourceKind;
  reason: string;
  confidence: Confidence;
  assessed_at: string;
  /** assessment id/version, suite, dataset, grading, executor, attempt (migration 0004) */
  provenance?: Record<string, unknown> | null;
}

export type Band = "High" | "Medium" | "Low";

/** A node in the role graph at competency granularity (what the gap map shows). */
export interface CompetencyNode {
  id: string;
  label: string;
  /** canonical skill this competency belongs to */
  skill: string;
  skill_label: string;
  /** 0-100, = skill market weight x share */
  weight: number;
  band: Band;
  /** JDs mentioning the parent skill */
  support: number;
  /** true when Meritly has a graded task for it */
  assessable: boolean;
  share: number;
}

export type GapState = "strength" | "weakness" | "unassessed" | "stale" | "recalled";

export interface CompetencyState {
  competency: string;
  level: Level;
  state: GapState;
  stale: boolean;
  ai_verified: boolean;
  claimed: boolean;
  /** latest assessment (pass or fail) */
  last_assessed_at: string | null;
  /** rows that justify the current state (best pass, or failures) */
  evidence: EvidenceRow[];
  /** rows held back because the AI assessment had low confidence */
  needs_review: EvidenceRow[];
}
