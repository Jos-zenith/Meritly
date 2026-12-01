/**
 * Hidden-test harness. Pure orchestration over a SqlRunner, so the same code
 * grades in Node (authoritative) and runs the visible check in the browser.
 */
import { Dataset, generate, hiddenSeeds, SCHEMA, toTables } from "@/lib/tasks/quickkart/generate";
import "server-only";
import { VISIBLE_TRAPS } from "@/lib/tasks/quickkart/generate";
import type { HiddenTest } from "@/lib/tasks/quickkart/hidden-tests";
import type { Table } from "@/lib/tasks/quickkart/columns";
import type { SqlTask } from "@/lib/tasks/catalog";

/** A public task plus its server-only hidden test suite (lib/assessment/suites). */
export type GradableSqlTask = SqlTask & { tests: HiddenTest[]; suiteVersion: string };
import { compareTables, mapColumns } from "./compare";
import { guardSql } from "./guard";
import { Cell, MAX_ROWS, SqlJob, SqlResult, SqlRunner } from "./types";

export const ENGINE_VERSION = "grader-1.0.0";

const SCHEMA_SPEC = Object.entries(SCHEMA).map(([t, cols]) => [t, cols.map(([c, ty]) => [c, ty] as const)]) as SqlJob["schema"];

export function buildJob(id: string, ds: Dataset, sql: string): SqlJob {
  return { id, schema: SCHEMA_SPEC, tables: toTables(ds), sql, maxRows: MAX_ROWS };
}

export type TestStatus = "pass" | "fail" | "skipped" | "error";

export interface TestResult {
  id: string;
  title: string;
  checks: string;
  competencies: string[];
  status: TestStatus;
  seeds: { seed: number; pass: boolean }[];
  expected_sample: Table | null;
  got_sample: { columns: string[]; rows: Cell[][] } | null;
  /** student-safe: names the rule, never hidden data */
  diagnosis_hint: string | null;
  /** RAW ONLY (server-side results table): numeric differences observed on a hidden dataset */
  detail?: string | null;
  /** How the hint was produced: a known-mistake signature match, or the test's generic hint. */
  hint_source: "signature" | "test" | "error" | null;
}

export interface CompetencyOutcome {
  competency: string;
  /** passed = all hidden tests tagged with it passed. skipped = only optional tests, not attempted. */
  outcome: "passed" | "failed" | "skipped";
  tests: string[];
}

export interface SqlGrading {
  kind: "sql";
  task_id: string;
  variant_seed: number;
  hidden_seeds: number[];
  guard_error: string | null;
  tests: TestResult[];
  passed: number;
  total: number;
  competencies: CompetencyOutcome[];
  engine_version: string;
  graded_at: string;
}

const sample = (rows: Cell[][], n = 6) => rows.slice(0, n);

/** Human-readable numeric delta for category-level results (T2 family). */
function describeDelta(got: { columns: string[]; rows: Cell[][] }, expected: Table): string | null {
  if (expected.columns[0] !== "category") return null;
  const idx = mapColumns(got.columns, expected.columns);
  if (idx[0] < 0 || idx[1] < 0) return null;
  const gotBy = new Map(got.rows.map((r) => [String(r[idx[0]] ?? "").toLowerCase(), r[idx[1]]]));
  const parts: string[] = [];
  for (const er of expected.rows) {
    const g = gotBy.get(String(er[0]).toLowerCase());
    const e = Number(er[1]);
    if (g === undefined) parts.push(`${er[0]} is missing`);
    else if (g === null) parts.push(`${er[0]} is NULL`);
    else if (Math.abs(Number(g) - e) > 0.01) {
      const d = Number(g) - e;
      parts.push(`${er[0]} is ${d > 0 ? "higher" : "lower"} by ${Math.abs(d).toFixed(2)}`);
    }
  }
  return parts.length ? parts.slice(0, 4).join("; ") + "." : null;
}

function diagnose(test: HiddenTest, ds: Dataset, res: SqlResult, expected: Table): { hint: string; source: TestResult["hint_source"]; detail: string | null } {
  if (!res.ok) return { hint: `SQL error: ${res.error}`, source: "error", detail: null };
  const cmp = compareTables(res, expected);
  if (cmp.missingColumns.length) {
    return { hint: `Missing column(s): ${cmp.missingColumns.join(", ")}. Expected columns: ${expected.columns.join(", ")}.`, source: "error", detail: null };
  }
  for (const m of test.mistakes) {
    if (compareTables(res, m.table(ds)).pass) return { hint: m.hint, source: "signature", detail: describeDelta(res, expected) };
  }
  const nulls = cmp.projected.filter((r) => r.some((c) => c === null)).length;
  const nullHint = nulls && expected.rows.every((r) => r.every((c) => c !== null))
    ? " Your result contains NULLs where a value is expected, which usually means a NULL was not handled (COALESCE)." : "";
  // Student-facing hint never carries hidden-dataset values; the numeric delta goes to the raw record only.
  return { hint: `${test.genericHint}${nullHint}`, source: "test", detail: describeDelta(res, expected) };
}

/** Authoritative grading: every hidden test on every hidden seed. */
/**
 * `opts.hiddenSeeds`: server-derived seeds for this attempt (lib/services/attempts.ts). Without it the
 * legacy derivation from the variant seed is used (tests, offline tooling only).
 */
export async function gradeSqlTask(task: GradableSqlTask, rawSql: string, variantSeed: number, runner: SqlRunner, opts: { hiddenSeeds?: number[] } = {}): Promise<SqlGrading> {
  const seeds = opts.hiddenSeeds ?? hiddenSeeds(variantSeed);
  const base = { kind: "sql" as const, task_id: task.id, variant_seed: variantSeed, hidden_seeds: seeds, engine_version: ENGINE_VERSION, graded_at: new Date().toISOString() };
  const g = guardSql(rawSql);
  if (!g.ok) {
    const tests: TestResult[] = task.tests.map((t) => ({
      id: t.id, title: t.title, checks: t.checks, competencies: t.competencies, status: "error", seeds: [],
      expected_sample: null, got_sample: null, diagnosis_hint: g.error, hint_source: "error",
    }));
    return { ...base, guard_error: g.error, tests, passed: 0, total: tests.filter((t) => !isOptional(task, t.id)).length, competencies: competencyOutcomes(task, tests) };
  }

  const plan: { test: HiddenTest; seed: number; ds: Dataset; expected: Table; jobId: string }[] = [];
  for (const test of task.tests) for (const seed of seeds) {
    const ds = generate(seed, test.traps);
    plan.push({ test, seed, ds, expected: test.oracle(ds), jobId: `${test.id}:${seed}` });
  }
  const results = await runner.run(plan.map((p) => buildJob(p.jobId, p.ds, g.sql)));
  const byId = new Map(results.map((r) => [r.id, r]));

  const tests: TestResult[] = task.tests.map((test) => {
    const runs = plan.filter((p) => p.test.id === test.id);
    const first = byId.get(runs[0].jobId);
    if (test.requiresColumns && first?.ok && mapColumns(first.columns, test.requiresColumns).some((i) => i < 0)) {
      return { id: test.id, title: test.title, checks: test.checks, competencies: test.competencies, status: "skipped", seeds: [], expected_sample: null, got_sample: null, diagnosis_hint: "Stretch not attempted: the result has no prev_month_net_revenue / mom_change columns.", hint_source: null };
    }
    const seedResults = runs.map((p) => {
      const r = byId.get(p.jobId);
      return { p, r, pass: !!r && r.ok && compareTables(r, p.expected).pass };
    });
    const failed = seedResults.find((s) => !s.pass);
    const status: TestStatus = !failed ? "pass" : failed.r && !failed.r.ok ? "error" : "fail";
    const shown = failed ?? seedResults[0];
    const d = failed && failed.r ? diagnose(test, failed.p.ds, failed.r, failed.p.expected) : null;
    return {
      id: test.id, title: test.title, checks: test.checks, competencies: test.competencies, status,
      seeds: seedResults.map((s) => ({ seed: s.p.seed, pass: s.pass })),
      expected_sample: { columns: shown.p.expected.columns, rows: sample(shown.p.expected.rows) },
      got_sample: shown.r && shown.r.ok ? { columns: shown.r.columns, rows: sample(shown.r.rows) } : null,
      diagnosis_hint: d?.hint ?? null,
      hint_source: d?.source ?? null,
      detail: d?.detail ?? null,
    };
  });

  const scored = tests.filter((t) => !isOptional(task, t.id));
  return { ...base, guard_error: null, tests, passed: scored.filter((t) => t.status === "pass").length, total: scored.length, competencies: competencyOutcomes(task, tests) };
}

const isOptional = (task: GradableSqlTask, testId: string) => !!task.tests.find((t) => t.id === testId)?.requiresColumns;

/** L2 rule input: a competency passes only if EVERY hidden test tagged with it passed. */
export function competencyOutcomes(task: GradableSqlTask, tests: TestResult[]): CompetencyOutcome[] {
  const comps = [...new Set(task.tests.flatMap((t) => t.competencies))];
  return comps.map((c) => {
    const tagged = tests.filter((t) => t.competencies.includes(c));
    const attempted = tagged.filter((t) => t.status !== "skipped");
    const outcome: CompetencyOutcome["outcome"] = !attempted.length ? "skipped" : attempted.every((t) => t.status === "pass") ? "passed" : "failed";
    return { competency: c, outcome, tests: tagged.map((t) => t.id) };
  });
}

// ------------------------------------------------------------------ visible run

export interface VisibleRun {
  guard_error: string | null;
  result: SqlResult | null;
  check: { pass: boolean; hint: string | null; expected_sample: Table } | null;
}

export function visibleDataset(variantSeed: number): Dataset {
  return generate(variantSeed, VISIBLE_TRAPS);
}

/** Instant feedback on the visible seed only (never counts). */
export async function runVisible(task: GradableSqlTask, rawSql: string, variantSeed: number, runner: SqlRunner): Promise<VisibleRun> {
  const g = guardSql(rawSql);
  if (!g.ok) return { guard_error: g.error, result: null, check: null };
  const ds = visibleDataset(variantSeed);
  const [res] = await runner.run([buildJob("visible", ds, g.sql)]);
  const fullTest = task.tests.find((t) => t.id.endsWith("_full"))!;
  const expected = fullTest.oracle(ds);
  if (!res.ok) return { guard_error: null, result: res, check: { pass: false, hint: `SQL error: ${res.error}`, expected_sample: { columns: expected.columns, rows: sample(expected.rows) } } };
  const pass = compareTables(res, expected).pass;
  const hint = pass ? null : diagnose(fullTest, ds, res, expected).hint;
  return { guard_error: null, result: res, check: { pass, hint, expected_sample: { columns: expected.columns, rows: sample(expected.rows) } } };
}

/**
 * What a student may see: no hidden-dataset rows, no hidden seeds, no numeric deltas.
 * The full grading (with samples and details) is kept server-side in assessment_results.
 */
export function studentSafe(g: SqlGrading): SqlGrading {
  return {
    ...g,
    hidden_seeds: [],
    tests: g.tests.map(({ detail: _d, ...t }) => ({ ...t, seeds: t.seeds.map((x, i) => ({ seed: i + 1, pass: x.pass })), expected_sample: null, got_sample: null })),
  };
}

/** The VISIBLE dataset as plain tables, generated on the server so browser and server agree. */
export function visibleTables(variantSeed: number) {
  return toTables(visibleDataset(variantSeed));
}

/** Expected output on the VISIBLE dataset (safe to show: the student can see that data). */
export function visibleExpected(task: GradableSqlTask, variantSeed: number): Table {
  const full = task.tests.find((t) => t.id.endsWith("_full"))!;
  return full.oracle(visibleDataset(variantSeed));
}
