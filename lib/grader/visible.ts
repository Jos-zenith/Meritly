/**
 * CLIENT-SAFE visible run: executes the student's query on the VISIBLE dataset in the browser and
 * compares it with the expected visible output. Both the visible tables and the expected output are
 * computed on the server and passed in as data: the browser never regenerates the dataset, because
 * the generator's shuffle is JS-engine dependent and a browser engine can produce different rows
 * than the server for the same seed (seen in e2e: Chromium vs Node, 30 Nov 2026).
 * Imports nothing that contains hidden tests, mistake signatures or the oracle.
 */
import { type TableName, SCHEMA } from "@/lib/tasks/quickkart/generate";
import type { Table } from "@/lib/tasks/quickkart/columns";
import { compareTables } from "./compare";
import { guardSql } from "./guard";
import { MAX_ROWS, type SqlJob, type SqlResult, type SqlRunner } from "./types";

export interface VisibleRun {
  guard_error: string | null;
  result: SqlResult | null;
  check: { pass: boolean; hint: string | null; expected_sample: Table } | null;
}

const SCHEMA_SPEC = Object.entries(SCHEMA).map(([t, cols]) => [t, cols.map(([c, ty]) => [c, ty] as const)]) as SqlJob["schema"];

export type VisibleTables = Record<TableName, (string | number | null)[][]>;

export async function runVisibleAgainst(expected: Table, tables: VisibleTables, rawSql: string, runner: SqlRunner): Promise<VisibleRun> {
  const g = guardSql(rawSql);
  if (!g.ok) return { guard_error: g.error, result: null, check: null };
  const [res] = await runner.run([{ id: "visible", schema: SCHEMA_SPEC, tables, sql: g.sql, maxRows: MAX_ROWS }]);
  const sample = { columns: expected.columns, rows: expected.rows.slice(0, 6) };
  if (!res.ok) return { guard_error: null, result: res, check: { pass: false, hint: `SQL error: ${res.error}`, expected_sample: sample } };
  const cmp = compareTables(res, expected);
  let hint: string | null = null;
  if (!cmp.pass) {
    hint = cmp.missingColumns.length
      ? `Missing column(s): ${cmp.missingColumns.join(", ")}.`
      : `Your result differs from the expected output on the visible data (${res.rows.length} rows returned, ${expected.rows.length} expected). Compare it with the expected rows below.`;
  }
  return { guard_error: null, result: res, check: { pass: cmp.pass, hint, expected_sample: sample } };
}
