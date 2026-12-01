import { after } from "next/server";
import { handler, ok } from "@/lib/api";
import { viewOf } from "@/lib/assessment/service";
import { driveExecution } from "@/lib/assessment/drive";
import { DomainError } from "@/lib/obs/log";

export const runtime = "nodejs";
export const maxDuration = 60;

const STALE_MS = 45_000;

/**
 * GET /api/assess/attempts/:id -> { status, submissionId, message }   (owner only)
 * Polled by the code workspace. If a queued/executing attempt has not moved for 45 s (e.g. the
 * request that started it was cut off), it nudges the job runner; work is leased, never duplicated.
 */
export const GET = handler(null, async ({ viewer, repo, req }) => {
  const id = new URL(req.url).pathname.split("/").pop() ?? "";
  const a = viewer.userId ? await repo.getAttempt(id) : null;
  if (!a || a.user_id !== viewer.userId || a.kind !== "code") throw new DomainError("not_found", "attempt_not_found", "Not found.");
  if ((a.status === "queued" || a.status === "executing") && Date.now() - Date.parse(a.updated_at) > STALE_MS) after(() => driveExecution(a.id, 45_000));
  return ok(viewOf(a));
}, { write: false, op: "assess.attempt", rateLimit: { limit: 120 } });
