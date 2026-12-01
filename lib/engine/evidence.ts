/**
 * Evidence ROW PRODUCERS (rowsFrom*) are live: graders and the viva use them to write ledger rows.
 * The STATE functions here (competencyState / allStates / STALE_DAYS) are SUPERSEDED by
 * lib/evidence/evaluate.ts (Persona 06) and are no longer used by any page; kept for unit tests.
 *
 * Evidence ladder (6.8). Pure functions over the append-only ledger.
 *
 *   L0 Claimed   in claimed_skills (display only, never raises a level)
 *   L1 Recalled  passed the concept check
 *   L2 Applied   passed ALL hidden tests tagged with the competency in >= 1 submission
 *   L3 Defended  L2 plus a passed viva on that same submission
 *   AI-verified  separate badge (audit rule), not a rung above L3
 *
 * Missing evidence is not zero: unassessed, failed (weakness) and stale are different states.
 */
import type { CompetencyOutcome } from "@/lib/grader/harness";
import type { CompetencyState, Confidence, EvidenceRow, GapState, Level, SourceKind } from "./types";

export const STALE_DAYS = 60;
const DAY = 86_400_000;

export const isStale = (iso: string, now: Date) => now.getTime() - new Date(iso).getTime() > STALE_DAYS * DAY;

/** Rows that may raise a level: passes that are not low-confidence. */
const counts = (r: EvidenceRow) => r.outcome === "passed" && r.confidence !== "low";

export function competencyState(ledger: EvidenceRow[], competency: string, now = new Date(), claimedSkills: string[] = []): CompetencyState {
  const rows = ledger.filter((r) => r.competency === competency);
  const passes = rows.filter(counts);
  const needs_review = rows.filter((r) => r.confidence === "low" && r.outcome !== "failed");
  const best = passes.reduce<EvidenceRow | null>((b, r) => (!b || r.level > b.level || (r.level === b.level && r.assessed_at > b.assessed_at) ? r : b), null);
  const level: Level = best ? best.level : 0;
  const failures = rows.filter((r) => r.outcome === "failed");
  const assessed = [...passes, ...failures].map((r) => r.assessed_at).sort();
  const last = assessed.length ? assessed[assessed.length - 1] : null;
  const stale = !!best && isStale(best.assessed_at, now);
  const ai_verified = rows.some((r) => r.ai_verified && r.outcome === "verified" && r.confidence !== "low");
  const claimed = rows.some((r) => r.outcome === "claimed") || claimedSkills.includes(competency);

  let state: GapState;
  if (level >= 2 && !stale) state = "strength";
  else if (level >= 2 && stale) state = "stale";
  else if (failures.length) state = "weakness";
  else if (level === 1) state = stale ? "stale" : "recalled";
  else state = "unassessed";

  const evidence = best ? [best, ...failures.filter((f) => f.assessed_at > best.assessed_at)] : failures;
  return { competency, level, state, stale, ai_verified, claimed, last_assessed_at: last, evidence, needs_review };
}

export function allStates(ledger: EvidenceRow[], competencies: string[], now = new Date(), claimed: string[] = []) {
  return new Map(competencies.map((c) => [c, competencyState(ledger, c, now, claimed)]));
}

type NewRow = Omit<EvidenceRow, "id" | "user_id">;

/**
 * Ledger rows produced by a graded SQL submission: L2 for every competency whose
 * tagged hidden tests ALL passed; a failure row for competencies with a failed test.
 * Skipped (optional, not attempted) competencies produce nothing.
 */
export function rowsFromSqlGrading(submissionId: string, outcomes: CompetencyOutcome[], at: string, kind: SourceKind = "sql"): NewRow[] {
  return outcomes
    .filter((o) => o.outcome !== "skipped")
    .map((o) => ({
      competency: o.competency,
      level: (o.outcome === "passed" ? 2 : 0) as Level,
      outcome: o.outcome === "passed" ? ("passed" as const) : ("failed" as const),
      ai_verified: false,
      source_submission: submissionId,
      source_kind: kind,
      reason: o.outcome === "passed" ? `Passed all hidden tests tagged with it: ${o.tests.join(", ")}` : `Failed hidden test(s) among: ${o.tests.join(", ")}`,
      confidence: "high" as Confidence,
      assessed_at: at,
    }));
}

/**
 * Rubric (LLM-judged) outcomes: a competency is applied (L2) when its criteria
 * average >= 1.5/2 and confidence is not low. Low confidence never upgrades:
 * the row is stored with confidence "low" (shown as needs human review).
 */
export function rowsFromRubric(submissionId: string, perCompetency: { competency: string; score: number; max: number }[], confidence: Confidence, at: string): NewRow[] {
  return perCompetency.map(({ competency, score, max }) => {
    const pass = max > 0 && score / max >= 0.75;
    return {
      competency,
      level: (pass ? 2 : 0) as Level,
      outcome: pass ? ("passed" as const) : ("failed" as const),
      ai_verified: false,
      source_submission: submissionId,
      source_kind: "writing" as SourceKind,
      reason: `AI-assessed rubric (uncalibrated beta): ${score}/${max} on criteria for this competency`,
      confidence,
      assessed_at: at,
    };
  });
}

/**
 * Viva (6.7): pass (>= 12/18, confidence not low) gives L3 for competencies that
 * reached L2 on THAT submission. A failed or low-confidence viva changes no level.
 */
export function rowsFromViva(ledger: EvidenceRow[], submissionId: string, total: number, confidence: Confidence, at: string): NewRow[] {
  const passed = total >= 12 && confidence !== "low";
  const l2 = [...new Set(ledger.filter((r) => r.source_submission === submissionId && r.outcome === "passed" && r.level === 2 && r.confidence !== "low").map((r) => r.competency))];
  if (!passed) return [];
  return l2.map((competency) => ({
    competency,
    level: 3 as Level,
    outcome: "passed" as const,
    ai_verified: false,
    source_submission: submissionId,
    source_kind: "viva" as SourceKind,
    reason: `Defended in viva: ${total}/18 (AI-assessed, uncalibrated beta)`,
    confidence,
    assessed_at: at,
  }));
}

/**
 * viva@2: the pass decision is made by deterministic code (lib/ai/viva/service.ts vivaOutcome) from
 * guarded AI scores; this rule turns a passed outcome into evidence exactly as viva@1 did: L3 for
 * competencies already at L2 (non-low confidence) on the defended submission. Owner of this rule
 * going forward: the evidence engine (Persona 06).
 */
export function rowsFromVivaOutcome(ledger: EvidenceRow[], submissionId: string, outcome: { passed: boolean; confidence: Confidence; total: number; max: number }, at: string): NewRow[] {
  if (!outcome.passed || outcome.confidence === "low") return [];
  const l2 = [...new Set(ledger.filter((r) => r.source_submission === submissionId && r.outcome === "passed" && r.level === 2 && r.confidence !== "low").map((r) => r.competency))];
  return l2.map((competency) => ({
    competency, level: 3 as Level, outcome: "passed" as const, ai_verified: false, source_submission: submissionId, source_kind: "viva" as SourceKind,
    reason: `Defended in viva@2: ${outcome.total}/${outcome.max} technical (AI-assessed beta, rule-based pass)`, confidence: outcome.confidence, assessed_at: at,
  }));
}

export function rowsFromClaims(claimed: string[], at: string): NewRow[] {
  return claimed.map((competency) => ({
    competency, level: 0 as Level, outcome: "claimed" as const, ai_verified: false, source_submission: null, source_kind: "claim" as SourceKind,
    reason: "Self-reported in profile (display only)", confidence: "high" as Confidence, assessed_at: at,
  }));
}

export const LEVEL_NAMES: Record<Level, string> = { 0: "Claimed", 1: "Recalled", 2: "Applied", 3: "Defended" };
