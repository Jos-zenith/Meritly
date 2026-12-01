/**
 * Deterministic grading engine (pure). Same outcomes + same rules -> same score.
 *
 *   case passes      only if EVERY run (every hidden dataset/variant) passes
 *   dimension score  points of passed scored cases / points of scored cases in that dimension
 *   overall          sum(weight_d x dimension_score_d), weights sum to 1, reported 0-100 (1 dp)
 *   optional cases   (stretch goals) never lower the score; they are reported and can add evidence
 *   competencies     passed only when every case tagged with it passed (the evidence rule);
 *                    the percentage is never converted into an evidence level
 */
import type { CaseMeta, CaseOutcome, CaseRun, CompetencyResult, DeterministicGrade, DimensionScore, GradingRules, StudentFailure } from "./types";

export function validateRules(rules: GradingRules, cases: CaseMeta[]): string[] {
  const errs: string[] = [];
  const sum = rules.dimensions.reduce((a, d) => a + d.weight, 0);
  if (Math.abs(sum - 1) > 1e-9) errs.push(`dimension weights sum to ${sum}, not 1`);
  const ids = new Set(rules.dimensions.map((d) => d.id));
  for (const c of cases) {
    if (!ids.has(c.dimension)) errs.push(`case ${c.id}: unknown dimension ${c.dimension}`);
    if (!(c.points > 0)) errs.push(`case ${c.id}: points must be > 0`);
  }
  for (const d of rules.dimensions) if (!cases.some((c) => c.dimension === d.id && !c.optional)) errs.push(`dimension ${d.id} has no scored case`);
  if (new Set(cases.map((c) => c.id)).size !== cases.length) errs.push("duplicate case ids");
  if (rules.pass_threshold < 0 || rules.pass_threshold > 100) errs.push("pass_threshold out of range");
  return errs;
}

/** Combine per-run results of one case. A missing optional feature -> skipped (not failed). */
export function caseOutcome(meta: CaseMeta, runs: CaseRun[]): CaseOutcome {
  const skipped = !!meta.optional && runs.length > 0 && runs.every((r) => r.failure === "missing_feature");
  const failedRun = runs.find((r) => r.verdict === "fail");
  const status: CaseOutcome["status"] = skipped ? "skipped" : failedRun || !runs.length ? "fail" : "pass";
  const failure: StudentFailure | null = status === "fail" ? failedRun?.failure ?? "wrong_output" : null;
  return {
    id: meta.id, title: meta.title, category: meta.category, dimension: meta.dimension, points: meta.points, optional: !!meta.optional, competencies: meta.competencies,
    status, failure, runs, feedback: status === "pass" ? meta.checks : status === "skipped" ? "Optional part not attempted." : meta.on_fail,
  };
}

export function scoreDimensions(rules: GradingRules, cases: CaseOutcome[]): DimensionScore[] {
  return rules.dimensions.map((d) => {
    const scored = cases.filter((c) => c.dimension === d.id && !c.optional);
    const possible = scored.reduce((a, c) => a + c.points, 0);
    const earned = scored.filter((c) => c.status === "pass").reduce((a, c) => a + c.points, 0);
    return { id: d.id, label: d.label, weight: d.weight, earned, possible, score: possible ? earned / possible : 0 };
  });
}

export function competencyResults(cases: CaseOutcome[]): CompetencyResult[] {
  const comps = [...new Set(cases.flatMap((c) => c.competencies))].sort();
  return comps.map((competency) => {
    const tagged = cases.filter((c) => c.competencies.includes(competency));
    const attempted = tagged.filter((c) => c.status !== "skipped");
    const outcome: CompetencyResult["outcome"] = !attempted.length ? "not_assessed" : attempted.every((c) => c.status === "pass") ? "passed" : "failed";
    return { competency, outcome, cases: tagged.map((c) => c.id) };
  });
}

export function grade(input: {
  assessment_id: string; version: string; suite_version: string; dataset_version: string; executor: string;
  rules: GradingRules; cases: CaseOutcome[]; graded_at: string;
}): DeterministicGrade {
  const dimensions = scoreDimensions(input.rules, input.cases);
  const score = Math.round(dimensions.reduce((a, d) => a + d.weight * d.score, 0) * 1000) / 10;
  return {
    assessment_id: input.assessment_id, version: input.version, suite_version: input.suite_version, dataset_version: input.dataset_version,
    grading_version: input.rules.version, executor: input.executor,
    score, passed: score >= input.rules.pass_threshold, dimensions, cases: input.cases, competencies: competencyResults(input.cases), graded_at: input.graded_at,
  };
}
