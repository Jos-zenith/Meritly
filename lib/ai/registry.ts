/**
 * Model and prompt registry. Every production AI call names a registered prompt version; every
 * stored AI output records it, so historical results stay interpretable after prompts change.
 *
 * Rules
 *  - A prompt's text, output schema or rubric never changes under an existing version. Change it
 *    → new version, new changelog line, regression run (`pnpm ai:eval`).
 *  - Retired versions stay listed: stored outputs still reference them.
 *  - Application code asks for a TIER, never a model name (lib/llm/config.ts).
 */
import { MODELS, type CallType, type Tier } from "@/lib/llm/config";

export interface ModelEntry { id: string; tier: Tier | "reference"; provider: "anthropic"; price_in_per_mtok: number; price_out_per_mtok: number; notes: string }

/** List prices (USD per 1M tokens), Anthropic first-party, as published Nov 2026. Used for cost estimates only. */
export const MODEL_REGISTRY: ModelEntry[] = [
  { id: "claude-haiku-5-5", tier: "fast", provider: "anthropic", price_in_per_mtok: 0.1, price_out_per_mtok: 0.5, notes: "Default FAST tier: extraction, phrasing. Prices for prompts up to 100K tokens." },
  { id: "claude-sonnet-5-5", tier: "judge", provider: "anthropic", price_in_per_mtok: 2, price_out_per_mtok: 10, notes: "Default JUDGE tier: rubric scoring, viva questions and evaluation." },
  { id: "claude-opus-5-5", tier: "reference", provider: "anthropic", price_in_per_mtok: 4, price_out_per_mtok: 20, notes: "Not used by default. Candidate for offline expert-label assistance only." },
];

export function priceOf(model: string) {
  return MODEL_REGISTRY.find((m) => m.id === model) ?? null;
}

/** USD cost of one call; null when the model has no registered price (reported as unknown, never guessed). */
export function costUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = priceOf(model);
  if (!p) return null;
  return Math.round(((inputTokens * p.price_in_per_mtok + outputTokens * p.price_out_per_mtok) / 1e6) * 1e6) / 1e6;
}

export type PromptStatus = "active" | "retired";

export interface PromptEntry {
  id: string;
  version: string;
  status: PromptStatus;
  feature: string;
  call_types: CallType[];
  /** output contract: Zod schema name + version (schema changes force a new prompt version) */
  output_schema: string;
  rubric?: string;
  purpose: string;
  failure_behaviour: string;
  changelog: string;
  module: string;
}

export const PROMPT_REGISTRY: PromptEntry[] = [
  { id: "extract-jd", version: "extract-jd@1", status: "active", feature: "JD extraction (legacy paste-a-JD)", call_types: ["jd_extraction"], output_schema: "JdExtraction@1", purpose: "Skills with verbatim evidence spans, experience, tools, responsibilities.", failure_behaviour: "Rule extractor; spans not found verbatim are dropped.", changelog: "Initial (pre-Persona 05).", module: "lib/llm/prompts/extract-jd.ts" },
  { id: "jd-interpret", version: "jd-interpret@1", status: "active", feature: "JD interpretation v2", call_types: ["jd_interpretation"], output_schema: "JdInterpretation@1", purpose: "Traceable requirements, eligibility, fresher suitability, ambiguities; mapping suggestions limited to canonical competency ids.", failure_behaviour: "Deterministic extractor result only, labelled; invalid or unverifiable items are dropped and counted.", changelog: "Persona 05: built on Persona 02's canonical matcher; mappings may be 'unresolved'.", module: "lib/ai/jd.ts" },
  { id: "rubric", version: "rubric@1", status: "active", feature: "T3 note and audit explanations", call_types: ["rubric_t3", "audit_explanation"], output_schema: "JudgeOut@1", rubric: "T3_CRITERIA@1 / audit criteria@1", purpose: "Analytic 0-2 rubric with verbatim quotes, double judge.", failure_behaviour: "ai_unavailable: saved, no evidence.", changelog: "Initial (pre-Persona 05).", module: "lib/llm/prompts/rubric.ts" },
  { id: "viva", version: "viva@1", status: "retired", feature: "Viva (fixed 3-question schedule)", call_types: ["viva_question", "viva_score"], output_schema: "QUOTE/QUESTION text; ScoreOut@1", rubric: "viva-rubric@1 (correctness, reasoning, consistency)", purpose: "Historical vivas only.", failure_behaviour: "Template question; unavailable score.", changelog: "Retired 30 Nov 2026 by viva@2; existing sessions keep rendering with their stored scores.", module: "lib/llm/prompts/viva.ts" },
  { id: "viva-question", version: "viva-question@2", status: "active", feature: "Adaptive viva: question", call_types: ["viva_question"], output_schema: "VivaQuestion@2", purpose: "One question for the stage chosen by the deterministic policy, quoting the student's submission.", failure_behaviour: "Grounded template question for the same stage.", changelog: "Persona 05: staged and adaptive; structured output; quote verified.", module: "lib/ai/viva/prompts.ts" },
  { id: "viva-evaluate", version: "viva-evaluate@2", status: "active", feature: "Adaptive viva: answer evaluation", call_types: ["viva_score"], output_schema: "VivaEvaluation@2", rubric: "viva-rubric@2", purpose: "Score the stage's dimensions 0-2 with verbatim evidence; classify strong/partial/incorrect/unclear.", failure_behaviour: "Turn marked unavailable; the viva cannot pass; no evidence.", changelog: "Persona 05: dimension rubric, uncertainty, injection screening.", module: "lib/ai/viva/prompts.ts" },
  { id: "explain-eval", version: "explain-eval@1", status: "active", feature: "Qualitative evaluation of a student's explanation", call_types: ["explanation_eval"], output_schema: "ExplanationEval@1", rubric: "explain-rubric@1", purpose: "Does the student's explanation of their graded work show correct reasoning, consistent with the deterministic result?", failure_behaviour: "Stored as unavailable/invalid; never affects grading or evidence.", changelog: "Persona 05: initial.", module: "lib/ai/explain.ts" },
  { id: "phrasing", version: "phrasing@1", status: "retired", feature: "Roadmap / taste / project phrasing", call_types: ["roadmap_phrasing", "taste_recommendation", "project_brief"], output_schema: "RoadmapOut@1, TasteOut@1, ProjectOut@1", purpose: "Historical roadmaps.", failure_behaviour: "Template phrasing.", changelog: "Roadmap phrasing retired by phrasing@2; taste and project brief unchanged (still recorded as phrasing@1).", module: "lib/llm/prompts/phrasing.ts" },
  { id: "phrasing", version: "phrasing@2", status: "active", feature: "Roadmap phrasing with observed evidence", call_types: ["roadmap_phrasing"], output_schema: "RoadmapOut@2", purpose: "Phrase deterministic roadmap items; 'why' must cite the observed fact given (failed check, JD support).", failure_behaviour: "Template phrasing that cites the same facts.", changelog: "Persona 05: observed-failure facts; output rejected if it names resources not in the item.", module: "lib/llm/prompts/phrasing.ts" },
];

export function prompt(version: string): PromptEntry {
  const p = PROMPT_REGISTRY.find((x) => x.version === version);
  if (!p) throw new Error(`unregistered prompt version ${version}`);
  return p;
}

export const configuredModels = () => ({ fast: MODELS.fast, judge: MODELS.judge });
