import type { Cell } from "./types";
import type { Table } from "@/lib/tasks/quickkart/columns";

export const FLOAT_TOL = 0.01;

export interface CompareResult {
  pass: boolean;
  missingColumns: string[];
  /** expected rows with no match in the result */
  missingRows: Cell[][];
  /** result rows with no match in the expected answer */
  extraRows: Cell[][];
  /** result projected onto the expected columns (case-insensitive) */
  projected: Cell[][];
}

const num = (v: Cell): number | null => {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) return Number(v);
  return null;
};

export function cellEq(a: Cell, b: Cell): boolean {
  if (a === null || b === null) return a === b;
  const na = num(a), nb = num(b);
  if (na !== null && nb !== null) return Math.abs(na - nb) <= FLOAT_TOL;
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

const rowEq = (a: Cell[], b: Cell[]) => a.length === b.length && a.every((c, i) => cellEq(c, b[i]));

/** Index of each expected column in the result, matched case-insensitively. -1 when missing. */
export function mapColumns(gotColumns: string[], expectedColumns: string[]): number[] {
  const lower = gotColumns.map((c) => c.trim().toLowerCase());
  return expectedColumns.map((c) => lower.indexOf(c.toLowerCase()));
}

/**
 * Compare a query result to an expected table, ignoring row order and extra
 * columns, matching column names case-insensitively, with a 0.01 float tolerance.
 */
export function compareTables(got: { columns: string[]; rows: Cell[][] }, expected: Table): CompareResult {
  const idx = mapColumns(got.columns, expected.columns);
  const missingColumns = expected.columns.filter((_, i) => idx[i] < 0);
  const projected = got.rows.map((r) => idx.map((j) => (j < 0 ? null : r[j] ?? null)));
  if (missingColumns.length) return { pass: false, missingColumns, missingRows: expected.rows, extraRows: [], projected };

  const used = new Array(projected.length).fill(false);
  const missingRows: Cell[][] = [];
  for (const er of expected.rows) {
    const k = projected.findIndex((gr, i) => !used[i] && rowEq(gr, er));
    if (k >= 0) used[k] = true;
    else missingRows.push(er);
  }
  const extraRows = projected.filter((_, i) => !used[i]);
  return { pass: missingRows.length === 0 && extraRows.length === 0, missingColumns, missingRows, extraRows, projected };
}

export const sameAnswer = (got: { columns: string[]; rows: Cell[][] }, expected: Table) => compareTables(got, expected).pass;
