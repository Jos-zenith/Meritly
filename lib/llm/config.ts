/**
 * Model routing (7.1). Env-configured, provider-agnostic call sites:
 * application code asks for a TIER, never a model name.
 */
import { provider } from "@/lib/ai/provider";

export type Tier = "fast" | "judge";

export type CallType =
  | "jd_extraction"
  | "taste_recommendation"
  | "roadmap_phrasing"
  | "project_brief"
  | "rubric_t3"
  | "audit_explanation"
  | "viva_question"
  | "viva_score"
  | "jd_interpretation"
  | "explanation_eval";

export const MODELS: Record<Tier, string> = {
  fast: process.env.LLM_FAST_MODEL || "claude-haiku-5-5",
  judge: process.env.LLM_JUDGE_MODEL || "claude-sonnet-5-5",
};

/** Output-token budgets per call type (7.1). */
export const TOKEN_BUDGET: Record<CallType, number> = {
  jd_extraction: 1500,
  taste_recommendation: 300,
  roadmap_phrasing: 2000,
  project_brief: 600,
  rubric_t3: 600,
  audit_explanation: 600,
  viva_question: 400,
  viva_score: 900,
  jd_interpretation: 2500,
  explanation_eval: 900,
};

export const TIER_OF: Record<CallType, Tier> = {
  jd_extraction: "fast",
  taste_recommendation: "fast",
  roadmap_phrasing: "fast",
  project_brief: "fast",
  rubric_t3: "judge",
  audit_explanation: "judge",
  viva_question: "judge",
  viva_score: "judge",
  jd_interpretation: "fast",
  explanation_eval: "judge",
};

export const SESSION_LIMIT_PER_HOUR = Number(process.env.LLM_SESSION_LIMIT_PER_HOUR || 30);
export const CALL_TIMEOUT_MS = 30_000;

/** AI is on when the active provider has credentials (or a test provider is injected). */
export const llmEnabled = () => provider().configured();

/** Indicative list prices (USD per 1M tokens); the source of truth is lib/ai/registry.ts. */
export const PRICE_PER_MTOK: Record<string, { in: number; out: number }> = {
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
};
