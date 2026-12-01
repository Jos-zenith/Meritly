import "server-only";
import { adminRepo, opsStore } from "@/lib/db";
import type { OpsStore } from "@/lib/db/repo";
import { RETRY_JOB, retryAttempt, STALE_GRADING_MS } from "@/lib/services/attempts";
import { EXECUTE_JOB, executeJobHandler } from "@/lib/assessment/service";
import type { JobHandler } from "./runner";

/** Registered background job kinds. Add new kinds here (each handler must be idempotent). */
export function jobHandlers(): Record<string, JobHandler> {
  return {
    [RETRY_JOB]: async (job) => {
      const id = String(job.payload.attempt_id ?? "");
      if (!id) throw new Error("payload.attempt_id missing");
      await retryAttempt(adminRepo(), id); // "skipped" (already graded / not retryable) is success
    },
    [EXECUTE_JOB]: executeJobHandler(adminRepo, opsStore),
  };
}

/**
 * Sweep: attempts stuck in grading (crashed request) or grading_failed without a live job get a
 * retry job. Idempotency key = attempt + grading run, so a sweep never duplicates work.
 */
export async function sweepStuckAttempts(ops: OpsStore = opsStore(), now = new Date()): Promise<number> {
  const stuck = await ops.listRetryableAttempts(new Date(now.getTime() - STALE_GRADING_MS).toISOString(), 50);
  for (const a of stuck) await ops.enqueueJob(RETRY_JOB, { attempt_id: a.id }, { idempotencyKey: `${RETRY_JOB}:${a.id}:${a.grading_runs}`, maxAttempts: 5 });
  return stuck.length;
}
