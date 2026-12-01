/**
 * viva-rubric@2. Versioned, dimension-based rubric for one viva answer.
 *
 * Each STAGE probes a different kind of understanding and scores three technical dimensions
 * (0-2 each, verbatim evidence required for any positive score). Clarity is scored separately and
 * never enters the technical total: fluency, grammar, accent and length are not competence.
 *
 * The turn's classification is computed HERE from the guarded scores, not taken from the model's
 * own label: the model's label is only used to recognise "unclear" (both runs must agree).
 */
export const VIVA_RUBRIC_VERSION = "viva-rubric@2";

export type Stage = "understanding" | "reasoning" | "application" | "debugging" | "tradeoffs" | "depth";
export const STAGES: Stage[] = ["understanding", "reasoning", "application", "debugging", "tradeoffs", "depth"];

export const STAGE_LABEL: Record<Stage, string> = {
  understanding: "Understanding: explain what you built",
  reasoning: "Reasoning: why this approach",
  application: "Application: a new scenario",
  debugging: "Debugging: find and fix a failure",
  tradeoffs: "Trade-offs: alternatives",
  depth: "Depth: edge cases and limits",
};

export type Dimension = "conceptual_correctness" | "technical_reasoning" | "application_to_work" | "debugging" | "tradeoffs";
export const DIMENSION_LABEL: Record<Dimension | "clarity", string> = {
  conceptual_correctness: "Conceptual correctness",
  technical_reasoning: "Technical reasoning",
  application_to_work: "Application to your own work",
  debugging: "Debugging",
  tradeoffs: "Trade-offs",
  clarity: "Clarity (reported only)",
};

export const DIMENSION_ANCHORS: Record<Dimension | "clarity", [string, string, string]> = {
  conceptual_correctness: ["States something technically wrong about how the code or data behaves, or nothing checkable.", "Mostly right with a gap or an imprecise claim.", "Technically right about what the code does / should do, consistent with the test results."],
  technical_reasoning: ["Asserts without explaining.", "Gives a reason but skips the mechanism.", "Explains the mechanism: row counts, grain, NULL semantics, state changes, metrics."],
  application_to_work: ["Talks in generalities unrelated to the submitted code.", "Refers to the code loosely.", "Ties the explanation to specific parts of the student's own code."],
  debugging: ["Cannot locate the cause of the failure or proposes an unrelated fix.", "Locates the area but the fix is incomplete or vague.", "Identifies the cause in the code and a fix that would make the failing check pass."],
  tradeoffs: ["No alternative, or an alternative that is wrong.", "Names an alternative without weighing it.", "Names a valid alternative and a concrete gain and cost (correctness, clarity, performance)."],
  clarity: ["Hard to follow.", "Understandable with effort.", "Clear and direct."],
};

export const STAGE_DIMENSIONS: Record<Stage, [Dimension, Dimension, Dimension]> = {
  understanding: ["conceptual_correctness", "technical_reasoning", "application_to_work"],
  reasoning: ["conceptual_correctness", "technical_reasoning", "application_to_work"],
  application: ["conceptual_correctness", "technical_reasoning", "application_to_work"],
  debugging: ["conceptual_correctness", "debugging", "application_to_work"],
  tradeoffs: ["conceptual_correctness", "technical_reasoning", "tradeoffs"],
  depth: ["conceptual_correctness", "technical_reasoning", "tradeoffs"],
};

export type Classification = "strong" | "partial" | "incorrect" | "unclear";

export interface DimensionScore { id: Dimension; score: number | null; scores: [number | null, number | null]; evidence_quotes: string[]; rationale: string; quote_failed: boolean }

export interface TurnEvaluation {
  rubric_version: string;
  stage: Stage;
  dimensions: DimensionScore[];
  clarity: number | null;
  technical: { score: number; max: number };
  classification: Classification;
  /** two independent runs disagreed, a quote failed, or the answer was flagged: not trustworthy */
  uncertain: boolean;
  needs_review: boolean;
  reasons: string[];
  misconception: string | null;
  injection_flagged: boolean;
}

/** Classification from guarded technical scores (the model's label is advisory only). */
export function classify(score: number, max: number, unclearVotes: number): Classification {
  const ratio = max ? score / max : 0;
  if (unclearVotes >= 2 && ratio <= 1 / 3) return "unclear";
  if (ratio >= 0.75) return "strong";
  if (ratio >= 0.4) return "partial";
  return "incorrect";
}
