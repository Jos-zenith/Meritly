/**
 * Evidence adapter: DeterministicGrade -> evidence rows (via the existing evidence rule).
 *
 *   rule        a competency is "passed" (L2 Applied) only when EVERY case tagged with it passed on
 *               every hidden variant; "failed" when any tagged case failed; untested -> no row.
 *               The overall percentage is never converted into a level.
 *   provenance  assessment id + version, suite, dataset, grading rules, executor, attempt, cases.
 *   timing      called only with a completed, persisted grade, inside the same transaction
 *               (record_submission_v2), so evidence never exists without its result.
 */
import type { NewEvidence } from "@/lib/db/types";
import type { Level, SourceKind } from "@/lib/engine/types";
import type { DeterministicGrade } from "./types";

export function evidenceFromGrade(g: DeterministicGrade, opts: { attemptId: string | null; sourceKind: SourceKind }): NewEvidence[] {
  const provenance = {
    assessment_id: g.assessment_id, assessment_version: g.version, suite_version: g.suite_version, dataset_version: g.dataset_version,
    grading_version: g.grading_version, executor: g.executor, attempt_id: opts.attemptId, score: g.score,
  };
  return g.competencies.filter((c) => c.outcome !== "not_assessed").map((c) => ({
    competency: c.competency,
    level: (c.outcome === "passed" ? 2 : 0) as Level,
    outcome: c.outcome === "passed" ? ("passed" as const) : ("failed" as const),
    ai_verified: false,
    source_submission: null,
    source_kind: opts.sourceKind,
    reason: c.outcome === "passed"
      ? `Passed every hidden case tagged with it in ${g.assessment_id}@${g.version}: ${c.cases.join(", ")}`
      : `Failed hidden case(s) in ${g.assessment_id}@${g.version} among: ${c.cases.join(", ")}`,
    confidence: "high" as const,
    assessed_at: g.graded_at,
    provenance: { ...provenance, cases: c.cases },
  }));
}
