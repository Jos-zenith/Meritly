import { z } from "zod/v4";
import { fail, handler, ok, requireProfile } from "@/lib/api";
import { nodeRunner } from "@/lib/grader/runner-node";
import { buildJob } from "@/lib/grader/harness";
import { compareTables } from "@/lib/grader/compare";
import { guardSql } from "@/lib/grader/guard";
import { generate, ALL_TRAPS } from "@/lib/tasks/quickkart/generate";
import { scoreChoices, TASTE_BACKEND, TASTE_ML, TASTE_SQL } from "@/lib/tasks/taste";

export const runtime = "nodejs";

const Body = z.object({ taskId: z.enum(["taste_data", "taste_backend", "taste_ml"]), answers: z.record(z.string(), z.number()).optional(), sql: z.string().max(5000).optional() });

/** Deterministic taste-task scoring. Results feed the role ranking on /discover. */
export const POST = handler(Body, async ({ body, viewer, repo }) => {
  await requireProfile(repo, viewer);
  let grading: Record<string, unknown>;
  if (body.taskId === "taste_data") {
    const g = guardSql(body.sql ?? "");
    if (!g.ok) return fail(g.error);
    // Score on 2 seeds: correct = DISTINCT orders per status.
    const results = await Promise.all([31, 77].map(async (seed) => {
      const ds = generate(seed, ALL_TRAPS);
      const counts = new Map<string, Set<number>>();
      for (const o of ds.orders) counts.set(o.status, (counts.get(o.status) ?? new Set()).add(o.order_id));
      const expected = { columns: TASTE_SQL.columns, rows: [...counts].map(([s, ids]) => [s, ids.size]) };
      const [r] = await nodeRunner.run([buildJob("taste", ds, g.sql)]);
      return { r, expected, pass: r.ok && compareTables(r, expected).pass };
    }));
    const pass = results.every((x) => x.pass);
    const first = results[0];
    const dupHint = first.r.ok && !pass ? "Close: some orders were ingested twice. COUNT(DISTINCT order_id) counts each order once." : null;
    grading = { score: pass ? 100 : first.r.ok ? 40 : 0, pass, hint: pass ? "Correct on two unseen datasets." : first.r.ok ? dupHint : `SQL error: ${(first.r as { error: string }).error}`, got: first.r.ok ? first.r.rows.slice(0, 5) : null };
  } else {
    const task = body.taskId === "taste_backend" ? TASTE_BACKEND : TASTE_ML;
    grading = scoreChoices(task, body.answers ?? {});
  }
  const sub = await repo.insertSubmission({ user_id: viewer.userId!, task_id: body.taskId, kind: "taste", variant_seed: null, answer: body.sql ?? JSON.stringify(body.answers ?? {}), grading, meta: {} });
  return ok({ submissionId: sub.id, grading });
});
