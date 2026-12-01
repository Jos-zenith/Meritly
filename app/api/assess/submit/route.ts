import { after } from "next/server";
import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";
import { opsStore } from "@/lib/db";
import { MAX_CODE_BYTES, submitCode } from "@/lib/assessment/service";
import { driveExecution } from "@/lib/assessment/drive";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ attemptId: z.string().uuid(), code: z.string().max(MAX_CODE_BYTES * 2) });

/**
 * POST /api/assess/submit  { attemptId, code } -> 202 { status, submissionId, message }
 * Stores the code on the server-issued attempt (pinned version) and queues execution. The score is
 * computed only on the server from executor outputs; nothing the client sends is trusted as a result.
 * Re-submitting a graded/running attempt returns its state; re-submitting after an infrastructure
 * failure re-runs the SAME saved code. 503 execution_unavailable when no executor is configured.
 */
export const POST = handler(Body, async ({ body, viewer, repo }) => {
  await requireProfile(repo, viewer);
  const view = await submitCode(repo, opsStore(), viewer.userId!, body.attemptId, body.code);
  if (view.status === "queued" || view.status === "executing") after(() => driveExecution(body.attemptId));
  return ok(view, 202);
}, { op: "assess.submit", rateLimit: { limit: 10 } });
