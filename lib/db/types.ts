import type { EvidenceRow } from "@/lib/engine/types";
import type { Plan } from "@/lib/engine/roadmap";

export interface Profile {
  id: string;
  handle: string;
  display_name: string | null;
  education: string | null;
  year: number | null;
  interests: string[];
  claimed_skills: string[];
  hours_per_week: number;
  target_weeks: number | null;
  /** null = "Not sure" */
  target_role: string | null;
  passport_public: boolean;
  is_demo: boolean;
  created_at: string;
}

export interface Submission {
  id: string;
  user_id: string;
  task_id: string;
  kind: "sql" | "writing" | "audit" | "taste" | "project" | "code";
  variant_seed: number | null;
  answer: string;
  grading: unknown;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface VivaTurn {
  n: number;
  /** v1: change_constraint | predict_output | explain_failure; v2: the stage */
  perturbation: string;
  quote: string;
  question: string;
  question_source: "llm" | "template";
  answer: string | null;
  score: unknown | null;
  /** v2 (Persona 05) fields; absent on viva@1 turns */
  version?: string;
  stage?: string;
  mode?: "primary" | "clarify" | "diagnostic" | "rephrase";
  follow_up_of?: number | null;
  policy_reason?: string;
  outcome?: "strong" | "partial" | "incorrect" | "unclear" | "uncertain" | "unavailable" | null;
  evaluation?: unknown | null;
  /** provenance of the AI calls behind this turn (provider, model, prompt/rubric versions, usage) */
  ai?: { question?: unknown; evaluation?: unknown[] };
}

export interface VivaSession {
  id: string;
  user_id: string;
  submission_id: string;
  turns: VivaTurn[];
  result: unknown | null;
  created_at: string;
}

export interface RoadmapRow {
  id: string;
  user_id: string;
  generated_at: string;
  plan: Plan & { phrasing?: Record<string, { title: string; why: string; deliverable: string }>; phrasing_source?: "llm" | "template"; role: string };
  based_on_snapshot: string | null;
  reason: string | null;
}

export type NewEvidence = Omit<EvidenceRow, "id" | "user_id">;

// ------------------------------------------------------------------ Persona 03 additions (migration 0003)

export type NewSubmission = Omit<Submission, "id" | "created_at">;

/** Server-issued, single-use assessment attempt. issued -> grading -> graded | grading_failed (-> grading). */
export type AttemptStatus = "issued" | "queued" | "executing" | "grading" | "graded" | "grading_failed" | "expired" | "cancelled";
export interface Attempt {
  id: string;
  user_id: string;
  task_id: string;
  kind: "sql" | "project" | "code";
  project_id: string | null;
  /** pins (migration 0004): fixed at issue, immutable */
  assessment_id: string | null;
  assessment_version: string | null;
  suite_version: string | null;
  dataset_version: string | null;
  grading_version: string | null;
  executor: string | null;
  /** provider tickets etc. so polling survives restarts without re-executing */
  execution_state: Record<string, unknown> | null;
  variant_seed: number;
  hidden_seed_commitment: string;
  status: AttemptStatus;
  answer: string | null;
  answer_sha256: string | null;
  submission_id: string | null;
  grader_version: string | null;
  grading_runs: number;
  last_error: string | null;
  issued_at: string;
  expires_at: string;
  submitted_at: string | null;
  graded_at: string | null;
  updated_at: string;
}
export type NewAttempt = Pick<Attempt, "id" | "user_id" | "task_id" | "kind" | "project_id" | "variant_seed" | "hidden_seed_commitment" | "expires_at" | "assessment_id" | "assessment_version" | "suite_version" | "dataset_version" | "grading_version" | "executor">;

/**
 * AI evaluation record (Persona 05, table ai_evaluations). Qualitative AI output about a target
 * (e.g. a student's explanation of a graded submission), stored apart from deterministic grading.
 * It never changes grading, evidence or readiness; Persona 06 decides whether and how to use it.
 */
export interface AiEvaluation {
  id: string;
  user_id: string;
  target_kind: "submission";
  target_id: string;
  feature: string;
  provider: string;
  model: string;
  prompt_version: string;
  schema_version: string;
  rubric_version: string | null;
  input_ref: string;
  /** ok | uncertain | needs_review | unavailable | invalid */
  status: "ok" | "uncertain" | "needs_review" | "unavailable" | "invalid";
  review_status: "not_required" | "pending" | "reviewed";
  student_input: string;
  output: unknown;
  validation: { ok: boolean; errors: string[] };
  usage: { latency_ms: number; input_tokens: number; output_tokens: number; cost_usd: number | null } | null;
  created_at: string;
}
export type NewAiEvaluation = Omit<AiEvaluation, "id" | "created_at">;

export type { EvidenceEvent } from "@/lib/evidence/lifecycle";

/** Server-only raw result of a graded attempt (assessment_results). */
export interface AssessmentResultRecord {
  assessment_id: string; assessment_version: string; suite_version: string; dataset_version: string; grading_version: string; executor: string;
  score: number; passed: boolean; dimensions: unknown; raw_outcomes: unknown; execution_meta: Record<string, unknown>;
}

export interface PassportShare {
  id: string;
  user_id: string;
  token_hash: string;
  label: string | null;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
  view_count: number;
  last_viewed_at: string | null;
}
export type PassportEventType = "share_created" | "share_revoked" | "viewed" | "denied_revoked" | "denied_expired" | "public_enabled" | "public_disabled";

export interface Entitlement {
  id: string;
  user_id: string;
  feature: string;
  status: "active" | "revoked";
  source: "payment" | "grant";
  source_ref: string;
  valid_from: string;
  valid_to: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
  created_at: string;
}

export interface PaymentEvent {
  id: number;
  provider: "razorpay";
  event_id: string;
  event_type: string;
  signature_valid: boolean;
  payload: unknown;
  status: "received" | "processed" | "ignored" | "failed";
  error: string | null;
  received_at: string;
  processed_at: string | null;
}

export interface Payment {
  id: string;
  provider: "razorpay";
  provider_payment_id: string;
  provider_order_id: string | null;
  user_id: string | null;
  plan_code: string;
  amount_minor: number;
  currency: string;
  status: "captured" | "refunded";
  captured_at: string;
  refunded_at: string | null;
  event_id: number | null;
}

export interface Job {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  idempotency_key: string | null;
  status: "queued" | "running" | "succeeded" | "failed" | "dead";
  attempts: number;
  max_attempts: number;
  run_after: string;
  locked_until: string | null;
  locked_by: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}
