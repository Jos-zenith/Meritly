import { z } from "zod/v4";
import { fail, handler, ok, requireProfile, verifySeed } from "@/lib/api";
import { SQL_TASKS } from "@/lib/tasks/catalog";
import { submitSql } from "@/lib/services/actions";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ taskId: z.string(), sql: z.string().min(1).max(20000), seed: z.number().int(), sig: z.string(), projectId: z.string().optional() });

/** Authoritative grading: hidden tests on 3 hidden seeds, server-side. Only this result counts. */
export const POST = handler(Body, async ({ body, viewer, repo }) => {
  const task = SQL_TASKS[body.taskId];
  if (!task) return fail("Unknown task.", 404);
  if (!verifySeed(viewer.userId!, body.seed, body.sig)) return fail("This attempt's dataset could not be verified. Reload the task to get a fresh one.", 400);
  await requireProfile(repo, viewer);
  let meta: Record<string, unknown> = {};
  if (body.projectId) {
    const proj = await repo.getSubmission(body.projectId);
    if (!proj || proj.user_id !== viewer.userId || proj.kind !== "project" || proj.variant_seed !== body.seed) return fail("Project not found.", 404);
    meta = { project_id: proj.id, brief: (proj.meta as { brief?: unknown }).brief };
  }
  const sub = await submitSql(repo, viewer.userId!, task, body.sql, body.seed, { kind: body.projectId ? "project" : "sql", meta });
  return ok({ submissionId: sub.id });
});
