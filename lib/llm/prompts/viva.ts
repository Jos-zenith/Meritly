/**
 * Defend-your-work viva (6.7). 3 turns, each grounded in the student's actual
 * submission and test results. Every question quotes a line/clause of the
 * submission (verified server-side) and uses one perturbation type.
 */
import { z } from "zod/v4";
import { callStructured, streamText } from "../client";
import { combineRuns, isVerbatim } from "../guards";
import type { DoubleJudgeResult } from "../guards";

export const VIVA_VERSION = "viva@1";
export type Perturbation = "change_constraint" | "predict_output" | "explain_failure";

export const PERTURBATION_LABEL: Record<Perturbation, string> = {
  change_constraint: "Change a constraint",
  predict_output: "Predict the output",
  explain_failure: "Explain a failure",
};

/** Deterministic schedule: explain a real failure first if there is one. */
export function vivaSchedule(failedTests: string[]): Perturbation[] {
  return failedTests.length ? ["explain_failure", "change_constraint", "predict_output"] : ["change_constraint", "predict_output", "change_constraint"];
}

export interface VivaContext {
  submission: string;
  taskTitle: string;
  rules: string[];
  tests: { title: string; status: string; hint: string | null }[];
}

const numbered = (s: string) => s.split("\n").map((l, i) => `${String(i + 1).padStart(2)}| ${l}`).join("\n");

const Q_SYSTEM = `You are an examiner running a short oral defence ("viva") of a student's SQL submission. You ask ONE question per turn.

Hard rules:
- Quote one line or clause from the SUBMISSION exactly (copy it character for character, max 120 characters).
- Ask a question of the required PERTURBATION TYPE about that quoted code:
  * change_constraint: change a business rule or data condition (e.g. "refunds can now be partial and repeated") and ask what must change in their code and why.
  * predict_output: give a tiny concrete scenario (e.g. one order with 2 items and 2 refund rows) and ask what their query returns for it.
  * explain_failure: refer to the FAILED TEST named in the input and ask them to explain why their code fails it.
- Do not reveal the answer. Do not ask about things not in the submission. One or two sentences.

Output EXACTLY this format and nothing else:
QUOTE: <exact text from the submission>
QUESTION: <your question>`;

export function vivaQuestionPrompt(ctx: VivaContext, p: Perturbation, previous: string[]): string {
  const failed = ctx.tests.filter((t) => t.status === "fail");
  return `TASK: ${ctx.taskTitle}\nRULES:\n${ctx.rules.map((r) => `- ${r}`).join("\n")}\n\nSUBMISSION (line numbers are not part of the code):\n${numbered(ctx.submission)}\n\nTEST RESULTS:\n${ctx.tests.map((t) => `- ${t.title}: ${t.status}${t.hint ? ` (diagnosis: ${t.hint})` : ""}`).join("\n")}\n\nPERTURBATION TYPE: ${p}${p === "explain_failure" && failed[0] ? `\nFAILED TEST TO USE: ${failed[0].title}` : ""}\n\nQUESTIONS ALREADY ASKED (do not repeat):\n${previous.map((q) => `- ${q}`).join("\n") || "- none"}`;
}

export async function* streamVivaQuestion(ctx: VivaContext, p: Perturbation, previous: string[], sessionId?: string | null) {
  return yield* streamText({ callType: "viva_question", promptVersion: VIVA_VERSION, system: Q_SYSTEM, user: vivaQuestionPrompt(ctx, p, previous), sessionId });
}

export function parseVivaQuestion(raw: string, submission: string): { quote: string; question: string } | null {
  const q = raw.match(/QUOTE:\s*([\s\S]*?)\n\s*QUESTION:\s*([\s\S]+)/i);
  if (!q) return null;
  const quote = q[1].trim().replace(/^`+|`+$/g, "").replace(/^["']|["']$/g, "");
  const question = q[2].trim();
  if (!isVerbatim(quote, submission) || question.length < 10) return null;
  return { quote, question };
}

/** Grounded fallback when the LLM is unavailable or its quote fails verification. */
export function templateQuestion(ctx: VivaContext, p: Perturbation): { quote: string; question: string } {
  const lines = ctx.submission.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("--"));
  const find = (re: RegExp) => lines.find((l) => re.test(l)) ?? lines[0] ?? ctx.submission.slice(0, 80);
  const failed = ctx.tests.find((t) => t.status === "fail");
  if (p === "explain_failure" && failed) {
    // Quote the line most related to the failed test, not just the first SQL keyword.
    const t = `${failed.title} ${failed.hint ?? ""}`.toLowerCase();
    const re = /fan-out|refund/.test(t) ? /join\s+refunds|refund/i : /null/.test(t) ? /discount|coalesce/i : /dupl|once|de-dup/.test(t) ? /distinct|group by/i
      : /cancel/.test(t) ? /status|where/i : /grain|discount/.test(t) ? /discount/i : /join|sum|where/i;
    const quote = find(re);
    return { quote, question: `Your submission failed the hidden test "${failed.title}". Looking at \`${quote}\`, what in your query causes that failure, and how would you fix it?` };
  }
  if (p === "change_constraint") {
    const quote = find(/refund|join/i);
    return { quote, question: `Suppose refunds can now be partial and repeated, so one order can have several refund rows. Given \`${quote}\`, does your total still come out right? What would you change, and why?` };
  }
  const quote = find(/coalesce|sum|count|group by/i);
  return { quote, question: `Consider one October order with 2 items (100 and 50), discount NULL, and 2 refund rows of 20 each. Walking through \`${quote}\`, what does your query contribute for that order?` };
}

const ScoreOut = z.object({
  criteria: z.array(z.object({ id: z.enum(["correctness", "reasoning", "consistency"]), score: z.number(), evidence_quotes: z.array(z.string()), rationale: z.string() })),
});

const S_SYSTEM = `You grade one answer in a student's oral defence of their own SQL submission. Score three criteria 0-2:
- correctness: is the answer technically right about what the SQL does / should do?
- reasoning: does it explain WHY (row counts, grain, NULL semantics), not just assert?
- consistency: is it consistent with what the student's submission actually does (not a different query)?
evidence_quotes must be copied WORD FOR WORD from the STUDENT ANSWER; a positive score without a verbatim quote is invalid. Grammar and fluency never lower a score. Return each criterion exactly once.`;

export async function scoreVivaTurn(opts: { ctx: VivaContext; quote: string; question: string; answer: string; sessionId?: string | null }): Promise<DoubleJudgeResult> {
  const user = `SUBMISSION:\n${numbered(opts.ctx.submission)}\n\nTEST RESULTS:\n${opts.ctx.tests.map((t) => `- ${t.title}: ${t.status}${t.hint ? ` (diagnosis: ${t.hint})` : ""}`).join("\n")}\n\nQUOTED CODE: ${opts.quote}\nQUESTION: ${opts.question}\n\nSTUDENT ANSWER:\n<<<\n${opts.answer}\n>>>`;
  const run = (order: string) => callStructured({ callType: "viva_score", promptVersion: VIVA_VERSION, system: `${S_SYSTEM}\nScore the criteria in this order: ${order}.`, user, schema: ScoreOut, sessionId: opts.sessionId });
  const [a, b] = await Promise.all([run("correctness, reasoning, consistency"), run("consistency, reasoning, correctness")]);
  return combineRuns(a.data.criteria, b.data.criteria, opts.answer, ["correctness", "reasoning", "consistency"]);
}
