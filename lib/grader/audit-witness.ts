/**
 * AI-output audit witnesses (server only: imports the defect answer key).
 */
import { generate, Traps } from "@/lib/tasks/quickkart/generate";
import { oracleT2 } from "@/lib/tasks/quickkart/oracle";
import { DEFECTS } from "@/lib/tasks/audit";
import { compareTables } from "./compare";
import { guardSql } from "./guard";
import { buildJob } from "./harness";
import type { SqlRunner } from "./types";

export interface WitnessResult { defect: string; fixed: boolean; seeds: { seed: number; pass: boolean }[]; error: string | null }

/** A defect counts as fixed when the corrected query matches the oracle on that defect's witness (2 seeds). */
export async function gradeAuditWitnesses(rawSql: string, runner: SqlRunner, seeds = [11, 23]): Promise<{ guard_error: string | null; witnesses: WitnessResult[] }> {
  const g = guardSql(rawSql);
  if (!g.ok) return { guard_error: g.error, witnesses: DEFECTS.map((d) => ({ defect: d.id, fixed: false, seeds: [], error: g.error })) };
  const plan = DEFECTS.flatMap((d) => seeds.map((seed) => {
    const ds = generate(seed, d.witness as Traps);
    return { d, seed, ds, expected: oracleT2(ds), jobId: `${d.id}:${seed}` };
  }));
  const results = await runner.run(plan.map((p) => buildJob(p.jobId, p.ds, g.sql)));
  const byId = new Map(results.map((r) => [r.id, r]));
  return {
    guard_error: null,
    witnesses: DEFECTS.map((d) => {
      const runs = plan.filter((p) => p.d.id === d.id).map((p) => {
        const r = byId.get(p.jobId);
        return { seed: p.seed, pass: !!r && r.ok && compareTables(r, p.expected).pass, err: r && !r.ok ? r.error : null };
      });
      return { defect: d.id, fixed: runs.every((x) => x.pass), seeds: runs.map(({ seed, pass }) => ({ seed, pass })), error: runs.find((x) => x.err)?.err ?? null };
    }),
  };
}
