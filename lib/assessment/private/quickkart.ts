/**
 * SERVER-ONLY. QuickKart hidden suites: the existing trap-isolated tests (unchanged logic) plus
 * per-case scoring metadata for the grading engine.
 */
import "server-only";
import { T1, T2 } from "@/lib/tasks/catalog";
import { T1_TESTS, T2_TESTS } from "@/lib/tasks/quickkart/hidden-tests";
import type { GradableSqlTask, SqlGrading } from "@/lib/grader/harness";
import { caseOutcome, grade } from "../grading";
import type { AssessmentVersion, CaseMeta, CaseRun, DeterministicGrade } from "../types";
import { QK_CLEAN_V1, QK_REVENUE_V1 } from "../registry";

type Scoring = Pick<CaseMeta, "category" | "dimension" | "points">;

const T1_SCORING: Record<string, Scoring> = {
  t1_dedup: { category: "data_quality", dimension: "data_quality", points: 1 },
  t1_null_customer: { category: "data_quality", dimension: "data_quality", points: 1 },
  t1_negative_price: { category: "data_quality", dimension: "data_quality", points: 1 },
  t1_cancelled: { category: "business_rule", dimension: "business_rules", points: 1 },
  t1_full: { category: "end_to_end", dimension: "end_to_end", points: 1 },
};
const T2_SCORING: Record<string, Scoring> = {
  t2_join_grain: { category: "functional", dimension: "functional", points: 1 },
  t2_refunds: { category: "functional", dimension: "functional", points: 1 },
  t2_refund_fanout: { category: "edge_case", dimension: "aggregation_integrity", points: 1 },
  t2_null_discount: { category: "data_quality", dimension: "data_quality", points: 1 },
  t2_dedup: { category: "data_quality", dimension: "data_quality", points: 1 },
  t2_cancelled: { category: "business_rule", dimension: "business_rules", points: 1 },
  t2_full: { category: "end_to_end", dimension: "end_to_end", points: 1 },
  t2_stretch_mom: { category: "functional", dimension: "functional", points: 1 },
};

interface SqlSuite { version: AssessmentVersion; task: GradableSqlTask; scoring: Record<string, Scoring> }

const SUITES: Record<string, SqlSuite> = {
  [T1.id]: { version: QK_CLEAN_V1, task: { ...T1, tests: T1_TESTS, suiteVersion: QK_CLEAN_V1.suite_version }, scoring: T1_SCORING },
  [T2.id]: { version: QK_REVENUE_V1, task: { ...T2, tests: T2_TESTS, suiteVersion: QK_REVENUE_V1.suite_version }, scoring: T2_SCORING },
};

export function sqlSuite(taskId: string): SqlSuite {
  const s = SUITES[taskId];
  if (!s) throw new Error(`no SQL suite for ${taskId}`);
  return s;
}

/** Task with its hidden tests, for grading on the server. */
export const gradable = (taskId: string): GradableSqlTask => sqlSuite(taskId).task;

export function caseMetas(taskId: string): CaseMeta[] {
  const { task, scoring } = sqlSuite(taskId);
  return task.tests.map((t) => ({
    id: t.id, title: t.title, ...scoring[t.id], competencies: t.competencies, optional: !!t.requiresColumns,
    checks: t.checks, on_fail: t.genericHint,
  }));
}

/** Engine view of a SQL grading: weighted dimensions + case outcomes (student-safe). */
export function gradeFromSql(taskId: string, g: SqlGrading): DeterministicGrade {
  const { version } = sqlSuite(taskId);
  const metas = new Map(caseMetas(taskId).map((m) => [m.id, m]));
  const cases = g.tests.map((t) => {
    const meta = metas.get(t.id)!;
    const runs: CaseRun[] = t.status === "skipped"
      ? [{ variant: 1, verdict: "fail", failure: "missing_feature" }]
      : t.seeds.length ? t.seeds.map((s, i) => ({ variant: i + 1, verdict: s.pass ? "pass" : "fail", failure: s.pass ? undefined : t.status === "error" ? (g.guard_error ? "guard_rejected" : "runtime_error") : "wrong_output" }))
      : [{ variant: 1, verdict: "fail", failure: g.guard_error ? "guard_rejected" : "runtime_error" }];
    const o = caseOutcome(meta, runs);
    // Signature hints name the exact rule that was broken without revealing data: prefer them.
    return t.status === "fail" && t.hint_source === "signature" && t.diagnosis_hint ? { ...o, feedback: t.diagnosis_hint } : o;
  });
  return grade({ assessment_id: version.assessment_id, version: version.version, suite_version: version.suite_version, dataset_version: version.dataset_version, executor: "sqljs", rules: version.grading, cases, graded_at: g.graded_at });
}
