/**
 * Assessment domain. Definition (what is asked) -> Attempt (authorised session, Persona 03)
 * -> Submission (the work) -> Executor (runs it) -> Orchestrator (hidden cases) -> Grading
 * (deterministic score) -> Rubric (qualitative, separate) -> Evidence adapter.
 *
 * Client-safe: this file holds types only. Hidden test content lives in lib/assessment/suites
 * (server-only).
 */

export type Pathway = "data_analyst" | "backend_dev" | "ml_engineer";

/** Validity is about evidence quality, independent of publication. */
export type Validity = "draft" | "internal_pilot" | "calibrated" | "deprecated";

export type TestCategory = "functional" | "edge_case" | "boundary" | "invalid_input" | "business_rule" | "data_quality" | "security" | "robustness" | "contract" | "performance" | "end_to_end";

export interface GradingDimension { id: string; label: string; weight: number; rationale: string }

export interface GradingRules {
  version: string;
  dimensions: GradingDimension[];
  /** overall score (0-100) at or above which the attempt is reported as "passed" */
  pass_threshold: number;
  rationale: string;
}

export interface ExecutionLimits { cpu_seconds: number; wall_seconds: number; memory_kb: number; output_kb: number }

export interface AssessmentVersion {
  assessment_id: string;
  version: string;
  status: "draft" | "published" | "deprecated";
  validity: Validity;
  pathway: Pathway;
  kind: "sql" | "code";
  title: string;
  objective: string;
  context: string;
  difficulty: "foundation" | "intermediate" | "advanced";
  prerequisites: string[];
  /** canonical competency ids (data/competency/model.json) this version can produce evidence for */
  competencies: string[];
  instructions: string[];
  io_contract: string;
  examples: { title: string; input: string; output: string }[];
  time_minutes: number;
  executor: "sqljs" | "judge0" | "judge0_extra";
  language: { name: string; judge0_language_id: number | null; judge0_instance: "ce" | "extra_ce" | null } | null;
  limits: ExecutionLimits;
  suite_version: string;
  dataset_version: string;
  grading: GradingRules;
  starter: string;
  /** pre-engine task id kept so historical submissions keep resolving */
  legacy_task_id?: string;
}

/** Per-case metadata of a hidden test (server-only content refers to these ids). */
export interface CaseMeta {
  id: string;
  title: string;
  category: TestCategory;
  competencies: string[];
  dimension: string;
  points: number;
  optional?: boolean;
  /** student-safe statements: what the case checks, and what a failure means. Never data. */
  checks: string;
  on_fail: string;
}

/** Student-attributable outcome of one run. */
export type StudentFailure = "wrong_output" | "compile_error" | "runtime_error" | "time_limit" | "memory_limit" | "output_limit" | "invalid_output" | "guard_rejected" | "missing_feature";
/** Never the student's fault: grading must not complete; the attempt becomes grading_failed. */
export type InfraFailure = "provider_unavailable" | "provider_error" | "internal_grading_error" | "persistence_error" | "invalid_assessment_version" | "unknown_infrastructure";

export class InfrastructureFailure extends Error {
  constructor(public kind: InfraFailure, message: string, public retryable = true) { super(message); }
}

export interface CaseRun { variant: number; verdict: "pass" | "fail"; failure?: StudentFailure; time_ms?: number | null; memory_kb?: number | null }

export interface CaseOutcome {
  id: string;
  title: string;
  category: TestCategory;
  dimension: string;
  points: number;
  optional: boolean;
  competencies: string[];
  status: "pass" | "fail" | "skipped";
  failure: StudentFailure | null;
  runs: CaseRun[];
  feedback: string;
}

export interface DimensionScore { id: string; label: string; weight: number; earned: number; possible: number; score: number }

export interface CompetencyResult { competency: string; outcome: "passed" | "failed" | "not_assessed"; cases: string[] }

/** Deterministic result. Student-safe: no hidden inputs, expected outputs, seeds or raw output. */
export interface DeterministicGrade {
  assessment_id: string;
  version: string;
  suite_version: string;
  dataset_version: string;
  grading_version: string;
  executor: string;
  score: number;
  passed: boolean;
  dimensions: DimensionScore[];
  cases: CaseOutcome[];
  competencies: CompetencyResult[];
  graded_at: string;
}

export interface FeedbackReport {
  summary: string;
  worked: string[];
  failed: { case: string; message: string }[];
  demonstrated: string[];
  weak: string[];
  next: string[];
}
