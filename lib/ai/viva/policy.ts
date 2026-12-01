/**
 * Adaptive viva policy (pure, deterministic). The MODEL writes questions and judges answers; this
 * code decides WHAT to ask next, so the sequence is reproducible, auditable and testable offline.
 *
 *   first turn     a real failing check exists -> debugging it; otherwise understanding
 *   strong         go deeper: next unasked stage on the ladder
 *                  understanding -> reasoning -> application -> tradeoffs -> depth
 *                  (debugging is inserted as soon as a failing check exists and was not asked)
 *   partial        one targeted clarification on the same stage, then move on
 *   incorrect      one diagnostic question on the same code (a concrete trace), then move on
 *   unclear        rephrase the same question once; the unclear turn is not scored against the
 *                  student (unclear is not ignorance)
 *   uncertain /    no adaptation signal: move on
 *   unavailable
 *
 * Length: 4 scored turns, at most 6 turns in total. A viva ends early only when 3 turns could not be
 * scored (provider down), because then no outcome can be reached.
 */
import type { Classification, Stage } from "./rubric";

export const SCORED_TURNS = 4;
export const MAX_TURNS = 6;

export type Mode = "primary" | "clarify" | "diagnostic" | "rephrase";

export interface PolicyTurn {
  stage: Stage;
  mode: Mode;
  /** null until answered; "unavailable" when the evaluation could not run */
  outcome: Classification | "uncertain" | "unavailable" | null;
}

export interface NextStep { stage: Stage; mode: Mode; follow_up_of: number | null; reason: string }

const LADDER: Stage[] = ["understanding", "reasoning", "application", "tradeoffs", "depth"];

export const scoredCount = (turns: PolicyTurn[]) => turns.filter((t) => t.outcome && t.outcome !== "unclear" && t.outcome !== "unavailable").length;

export function isFinished(turns: PolicyTurn[]): boolean {
  if (turns.some((t) => t.outcome === null)) return false;
  if (turns.length >= MAX_TURNS) return true;
  if (turns.filter((t) => t.outcome === "unavailable").length >= 3) return true;
  return scoredCount(turns) >= SCORED_TURNS;
}

export function nextStep(turns: PolicyTurn[], hasFailingCheck: boolean): NextStep | null {
  if (isFinished(turns)) return null;
  if (turns.some((t) => t.outcome === null)) return null; // answer the open question first
  const asked = new Set(turns.filter((t) => t.mode === "primary").map((t) => t.stage));
  const nextPrimary = (why: string): NextStep => {
    if (hasFailingCheck && !asked.has("debugging")) return { stage: "debugging", mode: "primary", follow_up_of: null, reason: `${why} A hidden check failed and has not been discussed yet.` };
    const s = LADDER.find((x) => !asked.has(x)) ?? "depth";
    return { stage: s, mode: "primary", follow_up_of: null, reason: why };
  };
  if (!turns.length) return nextPrimary("First question.");

  const i = turns.length - 1;
  const last = turns[i];
  const followUpsOnStage = turns.filter((t) => t.stage === last.stage && t.mode !== "primary").length;
  switch (last.outcome) {
    case "unclear":
      if (last.mode !== "rephrase" && followUpsOnStage < 2) return { stage: last.stage, mode: "rephrase", follow_up_of: i + 1, reason: "The last answer was unclear; asking the same thing differently (not counted against you)." };
      return nextPrimary("Moving on after a rephrased question.");
    case "partial":
      if (last.mode === "primary") return { stage: last.stage, mode: "clarify", follow_up_of: i + 1, reason: "The last answer was partly right; one targeted clarification." };
      return nextPrimary("Moving on after a clarification.");
    case "incorrect":
      if (last.mode === "primary") return { stage: last.stage, mode: "diagnostic", follow_up_of: i + 1, reason: "The last answer had an error; one diagnostic question on the same code." };
      return nextPrimary("Moving on after a diagnostic question.");
    case "strong":
      return nextPrimary("The last answer was strong; going deeper.");
    default:
      return nextPrimary("No reliable signal from the last answer; moving on.");
  }
}
