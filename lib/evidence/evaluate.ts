/**
 * Competency evaluation engine (evaluation@1). Pure and deterministic: the same ledger, events,
 * rule versions and clock give the same result.
 *
 * Level      highest level supported by ACCEPTED evidence, after capping each row by what its
 *            assessment can evidence (difficulty and coverage caps, data/competency/proficiency.json).
 *            L3 = L2 on a submission + an ACCEPTED viva on that same submission.
 * Confidence separate from level: independent repetitions raise it; conflicts and age lower it.
 * Conflict   failures AFTER the latest supporting demonstration, on assessments at least as hard.
 *            One lowers confidence; two or more mean the level is not currently supported.
 * States     not_assessed | insufficient_evidence | not_yet_demonstrated | demonstrated | needs_reassessment
 *            "No evidence" is never treated as inability.
 */
import type { EvidenceRow } from "@/lib/engine/types";
import { classify, dedupe, LIFECYCLE_VERSION, type ClassifiedEvidence, type EvidenceEvent } from "./lifecycle";
import { assessableMax, capEntry, capFor, competencyLabel, EVALUATION_VERSION, PROFICIENCY, type Level } from "./model";

export type CompetencyStatus = "not_assessed" | "insufficient_evidence" | "not_yet_demonstrated" | "demonstrated" | "needs_reassessment";
export type ConfidenceLevel = "high" | "medium" | "low";

export interface EvidenceRef {
  evidence_id: string;
  submission_id: string | null;
  assessment: string | null;
  assessment_version: string | null;
  source_kind: string;
  outcome: string;
  /** level the row claims and the level it can support after caps */
  raw_level: number;
  effective_level: number;
  status: string;
  assessed_at: string;
  reason: string;
}

export interface CompetencyEvaluation {
  competency: string;
  label: string;
  status: CompetencyStatus;
  level: Level;
  /** best level ever supported, even if not currently supported (conflicts / obsolescence) */
  historical_level: Level;
  confidence: ConfidenceLevel | null;
  confidence_reasons: string[];
  supporting: EvidenceRef[];
  conflicting: EvidenceRef[];
  pending: EvidenceRef[];
  excluded: EvidenceRef[];
  failures: EvidenceRef[];
  attempts: number;
  reassessment_suggested: boolean;
  /** highest level Meritly's current assessments can evidence */
  assessable_max: number;
  why: string;
  why_not_higher: string | null;
  last_evidence_at: string | null;
  versions: { evaluation: string; lifecycle: string; proficiency: string };
}

export interface EvalContext {
  now: Date;
  /** submission id -> task / assessment id, for rows recorded before provenance existed */
  submissionAssessment: (submissionId: string | null) => string | null;
}

const DAY = 86_400_000;
const STEP_DOWN: Record<ConfidenceLevel, ConfidenceLevel> = { high: "medium", medium: "low", low: "low" };
const DIFF = { foundation: 1, intermediate: 2, advanced: 3 } as const;

function assessmentOf(r: EvidenceRow, ctx: EvalContext): { id: string | null; version: string | null } {
  const p = (r.provenance ?? {}) as { assessment_id?: string; assessment_version?: string };
  return { id: p.assessment_id ?? ctx.submissionAssessment(r.source_submission), version: p.assessment_version ?? null };
}

function ref(c: ClassifiedEvidence, ctx: EvalContext): EvidenceRef {
  const a = assessmentOf(c.row, ctx);
  const cap = c.row.source_kind === "viva" ? (c.row.level >= 3 ? 3 : 0) : capFor(a.id, c.row.competency);
  return {
    evidence_id: c.row.id, submission_id: c.row.source_submission, assessment: a.id, assessment_version: a.version, source_kind: c.row.source_kind, outcome: c.row.outcome,
    raw_level: c.row.level, effective_level: c.row.outcome === "passed" ? Math.min(c.row.level, cap) : 0, status: c.status, assessed_at: c.row.assessed_at, reason: c.reason,
  };
}

const difficulty = (assessment: string | null) => DIFF[capEntry(assessment)?.difficulty ?? "foundation"];

export function evaluateCompetency(competency: string, ledger: EvidenceRow[], events: EvidenceEvent[], ctx: EvalContext): CompetencyEvaluation {
  const rows = dedupe(ledger.filter((r) => r.competency === competency));
  const classified = rows.map((r) => classify(r, events));
  const refs = classified.map((c) => ({ c, r: ref(c, ctx) }));
  const def = PROFICIENCY.competencies[competency];
  const max = assessableMax(competency).level;
  const label = competencyLabel(competency);

  const counted = refs.filter((x) => x.c.counts);
  const deterministic = counted.filter((x) => x.c.source === "deterministic_assessment");
  const passes = deterministic.filter((x) => x.r.outcome === "passed" && x.r.effective_level >= 1);
  const failures = deterministic.filter((x) => x.r.outcome === "failed");
  const pending = refs.filter((x) => x.c.status === "provisional" || x.c.status === "under_review").map((x) => x.r);
  const excluded = refs.filter((x) => ["revoked", "rejected", "superseded", "obsolete"].includes(x.c.status)).map((x) => x.r);
  const uncappedPass = deterministic.filter((x) => x.r.outcome === "passed" && x.r.effective_level === 0);

  // ---- level from deterministic passes (capped), then L3 via an accepted viva on an L2 submission
  let best = 0;
  for (const p of passes) best = Math.max(best, p.r.effective_level);
  const l2Subs = new Set(passes.filter((p) => p.r.effective_level >= 2).map((p) => p.r.submission_id));
  const acceptedViva = counted.filter((x) => x.r.source_kind === "viva" && x.r.outcome === "passed" && x.r.raw_level >= 3 && l2Subs.has(x.r.submission_id));
  const acceptedWriting = counted.filter((x) => x.r.source_kind === "writing" && x.r.outcome === "passed" && x.r.effective_level >= 1);
  for (const w of acceptedWriting) best = Math.max(best, w.r.effective_level);
  if (best >= 2 && acceptedViva.length) best = 3;
  const supportRows = [...passes, ...acceptedWriting, ...(best === 3 ? acceptedViva : [])].filter((x) => x.r.effective_level >= Math.min(best, 2) || x.r.source_kind === "viva");
  const latestSupport = supportRows.map((x) => x.r).sort((a, b) => b.assessed_at.localeCompare(a.assessed_at))[0] ?? null;

  // ---- conflicts: failures after the latest supporting demonstration, on assessments at least as hard
  const conflicting = latestSupport ? failures.filter((f) => f.r.assessed_at > latestSupport.assessed_at && difficulty(f.r.assessment) >= difficulty(latestSupport.assessment)).map((f) => f.r) : [];
  const historical = best as Level;
  let level = best as Level;
  let status: CompetencyStatus;
  const reassessAfter = PROFICIENCY.freshness_classes[def?.freshness ?? "fundamental"].reassess_after_days;
  const ageDays = latestSupport ? Math.floor((ctx.now.getTime() - Date.parse(latestSupport.assessed_at)) / DAY) : 0;
  const reassessment_suggested = !!latestSupport && ageDays > reassessAfter;

  if (!classified.some((c) => c.status !== "context" && c.status !== "badge")) status = "not_assessed";
  else if (best === 0 && failures.length) status = "not_yet_demonstrated";
  else if (best === 0) status = excluded.length && !pending.length ? "needs_reassessment" : "insufficient_evidence";
  else if (conflicting.length >= 2) { status = "needs_reassessment"; level = 0; }
  else status = "demonstrated";

  // ---- confidence (only for a supported level)
  let confidence: ConfidenceLevel | null = null;
  const confidence_reasons: string[] = [];
  if (level > 0) {
    const atLevel = new Set(passes.filter((p) => p.r.effective_level >= Math.min(level, 2)).map((p) => p.r.submission_id));
    confidence = atLevel.size >= 2 ? "high" : "medium";
    confidence_reasons.push(atLevel.size >= 2 ? `${atLevel.size} independent demonstrations at L${Math.min(level, 2)} (different submissions).` : "One demonstration at this level.");
    if (conflicting.length === 1) { confidence = "low"; confidence_reasons.push(`A later attempt (${conflicting[0].assessed_at.slice(0, 10)}) failed checks for this competency on an assessment at least as hard: conflicting evidence.`); }
    if (reassessment_suggested) { confidence = STEP_DOWN[confidence]; confidence_reasons.push(`Latest supporting evidence is ${ageDays} days old (reassessment suggested after ${reassessAfter} days for ${def?.freshness ?? "fundamental"} competencies).`); }
  }

  // ---- explanations
  const asm = (r: EvidenceRef | null) => (r?.assessment ? `${r.assessment}${r.assessment_version ? `@${r.assessment_version}` : ""}` : "an assessment");
  let why: string;
  if (status === "not_assessed") why = "No assessment evidence yet. This is not evidence of inability.";
  else if (status === "not_yet_demonstrated") why = `${failures.length} attempt${failures.length > 1 ? "s" : ""} did not pass every hidden check for this competency; no passing attempt yet. Not yet demonstrated, which is different from unable.`;
  else if (status === "insufficient_evidence") why = pending.length ? `Only provisional evidence (${pending.map((p) => p.source_kind).join(", ")}) awaiting review; it does not support a level until accepted.` : uncappedPass.length ? `Passed checks in ${asm(uncappedPass[0].r)}, which does not evidence this competency under the current mapping.` : "Evidence exists but none is accepted.";
  else if (status === "needs_reassessment") why = conflicting.length >= 2 ? `L${historical} was demonstrated, but ${conflicting.length} later attempts at least as hard failed checks for it. The level is not currently supported; a fresh attempt will settle it.` : `Previous evidence was revoked, superseded or comes from an obsolete assessment version (${excluded.map((e) => e.reason).join(" ")}).`;
  else {
    const top = latestSupport!;
    why = level === 3 ? `L2 on submission ${top.submission_id ?? ""} and an accepted viva defending it.` : `L${level}: passed every hidden check for ${label} in ${asm(top)} (${top.assessed_at.slice(0, 10)}); ${capEntry(top.assessment)?.difficulty ?? "unknown"}-difficulty assessments evidence at most L${capFor(top.assessment, competency)} for this competency.`;
  }
  let why_not_higher: string | null = null;
  if (level < 3 && status !== "not_assessed") {
    const next = (level + 1) as 1 | 2 | 3;
    if (next === 3) {
      const vivaPending = pending.some((p) => p.source_kind === "viva");
      why_not_higher = vivaPending ? "L3 needs the passed viva to be accepted by a reviewer (pending review)." : "L3 needs a passed and reviewed viva defending the submission that earned L2.";
    } else if (next > max) why_not_higher = `Meritly's current assessments can evidence at most L${max} for this competency (${def?.levels[String(next) as "1" | "2" | "3"] ?? "higher level"} is not yet assessable).`;
    else {
      const qualifying = assessableMax(competency).assessments.filter((a) => capFor(a.assessment, competency) >= next).map((a) => a.assessment);
      why_not_higher = `L${next} (${def?.levels[String(next) as "1" | "2" | "3"] ?? ""}) needs passing every hidden check for ${label} in ${qualifying.join(" or ")}.`;
    }
  } else if (status === "not_assessed") why_not_higher = max ? `Take ${assessableMax(competency).assessments.map((a) => a.assessment).join(" or ")} to start building evidence.` : "No Meritly assessment covers this competency yet.";

  const all = refs.map((x) => x.r);
  return {
    competency, label, status, level, historical_level: historical, confidence, confidence_reasons,
    supporting: level > 0 ? supportRows.map((x) => x.r) : [], conflicting, pending, excluded, failures: failures.map((f) => f.r), attempts: passes.length + failures.length,
    reassessment_suggested, assessable_max: max, why, why_not_higher,
    last_evidence_at: all.filter((r) => r.outcome !== "claimed").map((r) => r.assessed_at).sort().at(-1) ?? null,
    versions: { evaluation: EVALUATION_VERSION, lifecycle: LIFECYCLE_VERSION, proficiency: PROFICIENCY.version },
  };
}
