/**
 * Viva v2 orchestration (Persona 05 vertical slice).
 *
 *   context   built from the student's own graded submission: code, check results (student-safe),
 *             task rules, competency scope. Never hidden data.
 *   question  deterministic policy picks stage + mode; the model writes the question (verified
 *             quote, no repeats); otherwise a grounded template for the same stage.
 *   answer    double-judged evaluation with injection screening; outcome feeds the policy.
 *   outcome   deterministic aggregation (vivaOutcome). AI scores are inputs; the pass rule and any
 *             evidence are decided by code (lib/engine/evidence.ts), not by the model.
 * Every turn records provider, model, prompt/rubric versions, input reference, validation result,
 * tokens, latency and cost.
 */
import "server-only";
import type { Submission, VivaTurn } from "@/lib/db/types";
import type { SqlGrading } from "@/lib/grader/harness";
import type { DeterministicGrade } from "@/lib/assessment/types";
import { getVersion } from "@/lib/assessment/registry";
import { COMPETENCY_LABELS, SQL_TASKS } from "@/lib/tasks/catalog";
import { LlmUnavailable, type CallMeta } from "@/lib/llm/client";
import { screen } from "@/lib/ai/untrusted";
import { isFinished, MAX_TURNS, nextStep, SCORED_TURNS, scoredCount, type PolicyTurn } from "./policy";
import { evaluateAnswer, generateQuestion, templateQuestion, VIVA_EVALUATE_VERSION, VIVA_QUESTION_VERSION, VIVA_V2, type PriorTurn, type VivaContextV2 } from "./prompts";
import { VIVA_RUBRIC_VERSION, type Stage, type TurnEvaluation } from "./rubric";

export function vivaContextV2(sub: Submission): VivaContextV2 {
  const g = sub.grading as (SqlGrading & { kind?: string }) | { kind: "code"; assessment: DeterministicGrade } | null;
  if (g && g.kind === "code") {
    const a = (g as { assessment: DeterministicGrade }).assessment;
    const v = getVersion(a.assessment_id, a.version);
    return {
      submission: sub.answer, language: "python", taskTitle: v?.title ?? a.assessment_id, rules: v?.instructions ?? [],
      checks: a.cases.filter((c) => c.status !== "skipped").map((c) => ({ title: c.title, status: c.status === "pass" ? "pass" : "fail", note: c.status === "pass" ? null : c.feedback, competencies: c.competencies })),
      scope: [...new Set(a.cases.flatMap((c) => c.competencies))].map((c) => COMPETENCY_LABELS[c] ?? c),
    };
  }
  const sg = g as SqlGrading | null;
  const task = SQL_TASKS[sub.task_id];
  const tests = (sg?.tests ?? []).filter((t) => t.status !== "skipped");
  return {
    submission: sub.answer, language: "sql", taskTitle: task?.title ?? sub.task_id, rules: task?.rules ?? [],
    checks: tests.map((t) => ({ title: t.title, status: t.status === "pass" ? "pass" : t.status === "error" ? "error" : "fail", note: t.diagnosis_hint, competencies: t.competencies })),
    scope: [...new Set(tests.flatMap((t) => t.competencies))].map((c) => COMPETENCY_LABELS[c] ?? c),
  };
}

export const isV2 = (turns: VivaTurn[]) => turns.length === 0 || turns[0].version === VIVA_V2;

const policyTurns = (turns: VivaTurn[]): PolicyTurn[] => turns.map((t) => ({ stage: t.stage as Stage, mode: t.mode ?? "primary", outcome: t.answer === null ? null : t.outcome ?? "unavailable" }));
const prior = (turns: VivaTurn[]): PriorTurn[] => turns.map((t) => ({ stage: t.stage as Stage, mode: t.mode ?? "primary", quote: t.quote, question: t.question, answer: t.answer, misconception: (t.evaluation as TurnEvaluation | null)?.misconception ?? null }));

export interface AiCallRecord { provider: string; model: string; prompt_version: string; rubric_version?: string; input_ref: string | null; latency_ms: number; input_tokens: number; output_tokens: number; cost_usd: number | null; validation: "ok" | "fallback_template" | "unavailable"; note?: string }
const rec = (m: CallMeta, input_ref: string | null, extra: Partial<AiCallRecord> = {}): AiCallRecord => ({ provider: m.provider, model: m.model, prompt_version: m.prompt_version, input_ref, latency_ms: m.latency_ms, input_tokens: m.input_tokens, output_tokens: m.output_tokens, cost_usd: m.cost_usd, validation: "ok", ...extra });

export async function nextQuestionV2(sub: Submission, turns: VivaTurn[], sessionId?: string | null): Promise<VivaTurn | null> {
  const ctx = vivaContextV2(sub);
  const step = nextStep(policyTurns(turns), ctx.checks.some((c) => c.status !== "pass"));
  if (!step) return null;
  const p = prior(turns);
  let q: { quote: string; question: string };
  let source: VivaTurn["question_source"] = "template";
  let ai: AiCallRecord;
  try {
    const r = await generateQuestion(ctx, step.stage, step.mode, p, sessionId);
    q = r;
    source = "llm";
    ai = rec(r.meta, r.input_ref);
  } catch (e) {
    if (!(e instanceof LlmUnavailable)) throw e;
    q = templateQuestion(ctx, step.stage, step.mode, p);
    ai = { provider: "none", model: "template", prompt_version: VIVA_QUESTION_VERSION, input_ref: null, latency_ms: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, validation: e.reason === "invalid_output" ? "fallback_template" : "unavailable", note: e.reason };
  }
  return {
    n: turns.length + 1, version: VIVA_V2, perturbation: step.stage, stage: step.stage, mode: step.mode, follow_up_of: step.follow_up_of, policy_reason: step.reason,
    quote: q.quote, question: q.question, question_source: source, answer: null, score: null, outcome: null, evaluation: null, ai: { question: ai },
  };
}

export async function evaluateTurnV2(sub: Submission, turns: VivaTurn[], answer: string, sessionId?: string | null): Promise<VivaTurn> {
  const ctx = vivaContextV2(sub);
  const cur = { ...turns[turns.length - 1] };
  cur.answer = answer.slice(0, 2000);
  try {
    const r = await evaluateAnswer(ctx, cur.stage as Stage, cur.quote, cur.question, cur.answer, sessionId, cur.n * 31 + 7);
    cur.evaluation = r.evaluation;
    cur.outcome = r.evaluation.uncertain ? "uncertain" : r.evaluation.classification;
    cur.score = { total: r.evaluation.technical.score, max: r.evaluation.technical.max, confidence: r.evaluation.uncertain ? "low" : "medium", reasons: r.evaluation.reasons };
    cur.ai = { ...(cur.ai ?? {}), evaluation: r.meta.map((m) => rec(m, r.input_ref, { rubric_version: VIVA_RUBRIC_VERSION })) };
  } catch (e) {
    if (!(e instanceof LlmUnavailable)) throw e;
    const flagged = screen(cur.answer).flagged;
    cur.evaluation = null;
    cur.outcome = "unavailable";
    cur.score = { unavailable: e.message };
    cur.ai = { ...(cur.ai ?? {}), evaluation: [{ provider: "none", model: "none", prompt_version: VIVA_EVALUATE_VERSION, rubric_version: VIVA_RUBRIC_VERSION, input_ref: null, latency_ms: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, validation: "unavailable", note: `${e.reason}${flagged ? "; answer flagged by screening" : ""}` }] };
  }
  return cur;
}

export interface VivaOutcomeV2 {
  version: string;
  rubric_version: string;
  total: number;
  max: number;
  ratio: number;
  scored_turns: number;
  turns: number;
  passed: boolean;
  confidence: "medium" | "low";
  needs_review: boolean;
  unavailable: boolean;
  clarity_avg: number | null;
  label: string;
  rule: string;
  granted?: string[];
}

export const PASS_RATIO = 2 / 3;
export const VIVA_V2_RULE = `Pass = at least ${SCORED_TURNS - 1} scored answers, technical score ≥ ${Math.round(PASS_RATIO * 100)}% of the maximum, and no answer held for review. Unclear answers are rephrased and not counted. Clarity is reported but never scored. Passing records L3 Defended for competencies already at L2 on this submission.`;

/** Deterministic aggregation of a finished v2 viva. */
export function vivaOutcome(turns: VivaTurn[]): VivaOutcomeV2 {
  const evals = turns.map((t) => t.evaluation as TurnEvaluation | null);
  const scored = turns.filter((t, i) => t.outcome && t.outcome !== "unclear" && t.outcome !== "unavailable" && evals[i]);
  const total = scored.reduce((s, t) => s + (t.evaluation as TurnEvaluation).technical.score, 0);
  const max = scored.reduce((s, t) => s + (t.evaluation as TurnEvaluation).technical.max, 0);
  const unavailable = scored.length < SCORED_TURNS - 1;
  const review = evals.some((e) => e && (e.uncertain || e.injection_flagged));
  const clar = evals.filter((e): e is TurnEvaluation => !!e && e.clarity !== null).map((e) => e.clarity!);
  const ratio = max ? total / max : 0;
  return {
    version: VIVA_V2, rubric_version: VIVA_RUBRIC_VERSION, total, max, ratio: Math.round(ratio * 1000) / 1000, scored_turns: scored.length, turns: turns.length,
    passed: !unavailable && !review && ratio >= PASS_RATIO, confidence: review ? "low" : "medium", needs_review: review, unavailable,
    clarity_avg: clar.length ? Math.round((clar.reduce((a, b) => a + b, 0) / clar.length) * 10) / 10 : null,
    label: "AI-assessed (beta, not yet calibrated against expert labels)", rule: VIVA_V2_RULE,
  };
}

export const vivaDone = (turns: VivaTurn[]) => isFinished(policyTurns(turns));
export { MAX_TURNS, SCORED_TURNS, scoredCount };
