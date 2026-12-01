/**
 * Student feedback grounded in the actual grade. Uses only student-safe case statements
 * (checks / on_fail / signature hints) and failure classes: never hidden inputs or expected output.
 */
import { LIBRARY } from "@/lib/tasks/projects";
import type { CaseOutcome, DeterministicGrade, FeedbackReport, StudentFailure } from "./types";

const FAILURE_TEXT: Record<StudentFailure, string> = {
  wrong_output: "",
  compile_error: "Your code did not compile or has a syntax error, so this case could not run.",
  runtime_error: "Your code raised an error while handling this case.",
  time_limit: "Your code ran out of time on this case (look for loops that never end or very slow work).",
  memory_limit: "Your code used more memory than allowed on this case.",
  output_limit: "Your code printed more output than allowed; print only the required result.",
  invalid_output: "The output did not follow the required format, so it could not be checked.",
  guard_rejected: "The query was rejected before running (only a single read-only SELECT/WITH statement is allowed).",
  missing_feature: "",
};

export const caseMessage = (c: CaseOutcome) => [c.failure ? FAILURE_TEXT[c.failure] : "", c.feedback].filter(Boolean).join(" ");

export function buildFeedback(g: DeterministicGrade, labels: Record<string, string> = {}): FeedbackReport {
  const L = (id: string) => labels[id] ?? id;
  const failed = g.cases.filter((c) => c.status === "fail");
  const worked = g.cases.filter((c) => c.status === "pass").map((c) => c.feedback);
  const demonstrated = g.competencies.filter((c) => c.outcome === "passed").map((c) => L(c.competency));
  const weakIds = g.competencies.filter((c) => c.outcome === "failed").map((c) => c.competency);
  const weakest = [...g.dimensions].filter((d) => d.possible && d.score < 1).sort((a, b) => a.score - b.score || b.weight - a.weight)[0];
  const next: string[] = [];
  for (const id of weakIds) {
    const learn = LIBRARY.find((i) => i.kind === "learn" && i.targets.includes(id));
    if (learn) next.push(`${learn.title}: ${learn.deliverable}`);
  }
  if (failed.length) next.push(`Then retry: a new attempt uses fresh hidden data, so fix the rule rather than the specific case.${weakest ? ` Start with "${weakest.label}", your weakest area.` : ""}`);
  else next.push(g.executor === "sqljs" ? "Defend this work in the viva, or move on to the next assessment in your pathway." : "Move on to the next assessment in your pathway: this result is now on your passport as test-verified evidence.");
  const crash = failed.find((c) => c.failure && ["compile_error", "runtime_error", "time_limit", "memory_limit"].includes(c.failure));
  const summary = !failed.length
    ? `Every scored case passed (${g.score}/100).`
    : crash && failed.every((c) => c.failure === crash.failure)
      ? `${FAILURE_TEXT[crash.failure!]} Fix that first: it affects every case it touches (${g.score}/100).`
      : `${g.score}/100. ${failed.length} of ${g.cases.filter((c) => !c.optional).length} scored cases failed${weakest ? `; the weakest area is ${weakest.label.toLowerCase()}` : ""}.`;
  return { summary, worked, failed: failed.map((c) => ({ case: c.title, message: caseMessage(c) })), demonstrated, weak: weakIds.map(L), next };
}
