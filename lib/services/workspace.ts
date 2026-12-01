import "server-only";
import { SCHEMA, TableName, toTables } from "@/lib/tasks/quickkart/generate";
import { runVisible, visibleDataset } from "@/lib/grader/harness";
import { nodeRunner } from "@/lib/grader/runner-node";
import { T2 } from "@/lib/tasks/catalog";
import { gradable } from "@/lib/assessment/private/quickkart";
import type { Submission } from "@/lib/db/types";
import type { SchemaTable } from "@/components/sql-workspace";

/** Schema + a few sample rows of the visible dataset (the hidden datasets are never sent). */
export function schemaWithSamples(seed: number): SchemaTable[] {
  const ds = visibleDataset(seed);
  const tables = toTables(ds);
  return (Object.keys(SCHEMA) as TableName[]).map((t) => ({
    name: t,
    columns: SCHEMA[t].map(([c, ty]) => [c, ty] as [string, string]),
    sample: tables[t].slice(0, 6),
    rowCount: tables[t].length,
  }));
}

/** The student's own T2 output on THEIR visible dataset (used by T3, which must use their numbers). */
export async function t2VisibleOutput(t2: Submission) {
  const r = await runVisible(gradable(T2.id), t2.answer, t2.variant_seed ?? 1, nodeRunner);
  return r.result?.ok ? { columns: r.result.columns, rows: r.result.rows } : null;
}
