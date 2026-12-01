import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";
import { opsStore } from "@/lib/db";
import { submitAttempt } from "@/lib/services/attempts";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ attemptId: z.string().uuid(), sql: z.string().min(1).max(20000) });

/**
 * POST /api/sql/submit  { attemptId, sql } -> { submissionId, replay }
 * Authoritative grading on the attempt's hidden datasets. The attempt is the idempotency key:
 * a replay returns the same submission; 409 while grading; 503 grading_delayed on an
 * infrastructure fault (answer saved, retried by the worker).
 */
export const POST = handler(Body, async ({ body, viewer, repo, requestId }) => {
  await requireProfile(repo, viewer);
  const r = await submitAttempt(repo, opsStore(), viewer.userId!, body.attemptId, body.sql, { requestId });
  return ok(r);
}, { op: "sql.submit", rateLimit: { limit: 20 } });
