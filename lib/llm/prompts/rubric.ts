/**
 * Analytic rubric scoring (JUDGE tier) for T3 and audit explanations, with the
 * 6.6 guards: verbatim evidence quotes, two independent runs with shuffled
 * criterion order, low confidence on disagreement. Language quality is scored
 * separately and never reduces substance scores.
 */
import { z } from "zod/v4";
import { callStructured } from "../client";
import { combineRuns, DoubleJudgeResult, shuffled } from "../guards";

export const RUBRIC_VERSION = "rubric@1";

export interface Criterion {
  id: string;
  label: string;
  /** two anchors: what a 2 looks like, what a 0 looks like */
  anchors: [string, string];
}

const JudgeOut = z.object({
  criteria: z.array(z.object({
    id: z.string(),
    score: z.number(),
    evidence_quotes: z.array(z.string()),
    rationale: z.string(),
  })),
  language_quality: z.object({ score: z.number(), note: z.string() }),
});

const SYSTEM = `You are a strict, fair grader using an ANALYTIC rubric. Score each criterion independently as 0, 1 or 2.

Rules:
- Ground every positive score in the student's text: evidence_quotes must be copied WORD FOR WORD from the STUDENT TEXT (short phrases, max 20 words each). Never paraphrase inside a quote. If you cannot quote supporting text, the score must be 0.
- Use only the GROUND TRUTH facts provided to judge correctness. Do not do your own arithmetic beyond comparing numbers.
- Judge substance only in the criteria. Grammar, spelling and fluency must NOT lower any criterion score; report them only in language_quality (0-2).
- rationale: one sentence per criterion.
- Return every criterion id exactly once.`;

export async function judgeRubric(opts: {
  task: string;
  groundTruth: string;
  studentText: string;
  criteria: Criterion[];
  sessionId?: string | null;
  seed: number;
}): Promise<DoubleJudgeResult & { language_quality: { score: number; note: string } | null }> {
  const render = (order: Criterion[]) =>
    order.map((c) => `- id: ${c.id}\n  criterion: ${c.label}\n  anchor score 2: ${c.anchors[0]}\n  anchor score 0: ${c.anchors[1]}`).join("\n");
  const ids = opts.criteria.map((c) => c.id);
  const run = (order: Criterion[]) =>
    callStructured({
      callType: opts.task === "audit" ? "audit_explanation" : "rubric_t3",
      promptVersion: RUBRIC_VERSION,
      system: SYSTEM,
      user: `TASK:\n${opts.task}\n\nGROUND TRUTH (deterministic, computed by Meritly):\n${opts.groundTruth}\n\nRUBRIC (score each 0-2):\n${render(order)}\n\nSTUDENT TEXT:\n<<<\n${opts.studentText}\n>>>`,
      schema: JudgeOut,
      sessionId: opts.sessionId,
      validate: (d) => {
        const got = new Set(d.criteria.map((c) => c.id));
        const missing = ids.filter((i) => !got.has(i));
        return missing.length ? `Missing criteria: ${missing.join(", ")}` : null;
      },
    });
  const [a, b] = await Promise.all([run(shuffled(opts.criteria, opts.seed)), run(shuffled(opts.criteria, opts.seed + 7919))]);
  const combined = combineRuns(a.data.criteria, b.data.criteria, opts.studentText, ids);
  const lq = Math.min(a.data.language_quality.score, b.data.language_quality.score);
  return { ...combined, language_quality: { score: Math.max(0, Math.min(2, Math.round(lq))), note: a.data.language_quality.note } };
}

export const T3_CRITERIA: Criterion[] = [
  { id: "driver", label: "Names the actual driver of the change, using the student's own numbers", anchors: ["\"Net revenue per order fell because refunds per order roughly doubled (from 12 to 25), mostly in Electronics.\" - names the driver from the ground truth with numbers.", "\"Revenue fell because of market conditions.\" - generic, no driver from the data."] },
  { id: "figures", label: "Supports the claim with specific figures from the analysis", anchors: ["Cites at least two concrete figures (e.g. order counts, category net revenue) consistent with the ground truth.", "No figures, or figures that contradict the ground truth."] },
  { id: "limitation", label: "States a limitation or assumption", anchors: ["\"This assumes refunds are attributed to the order month; late refunds could shift October further.\"", "No caveat at all, or a vague 'data may be wrong'."] },
  { id: "action", label: "Recommends a concrete next action for the ops head", anchors: ["\"Audit the 3 Electronics orders with repeated refunds this week and cap goodwill refunds at 20%.\" - specific, owned, doable.", "\"We should improve revenue.\" - not actionable."] },
  { id: "audience", label: "Concise and suited to an ops lead (answer first, no jargon like LEFT JOIN or CTE)", anchors: ["Opens with the answer, plain language, short sentences.", "Walks through SQL steps or uses technical jargon the ops head would not use."] },
];

export function auditCriteria(defects: { id: string; title: string; consequence: string }[]): Criterion[] {
  return defects.map((d) => ({
    id: d.id,
    label: `Explanation of ${d.id} (${d.title}) states the correct consequence`,
    anchors: [`States the consequence: ${d.consequence.split(". Fix")[0]}.`, "Only restates the code (e.g. 'there is no COALESCE') without saying what goes wrong in the numbers, or states a wrong consequence."],
  }));
}
