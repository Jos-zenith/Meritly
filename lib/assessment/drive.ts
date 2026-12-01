import "server-only";
import { adminRepo, opsStore } from "@/lib/db";
import { runJobs } from "@/lib/jobs/runner";
import { log } from "@/lib/obs/log";
import { EXECUTE_JOB, executeJobHandler } from "./service";

/**
 * Run due code-execution jobs right after a response is sent (Next `after()`), so a student does not
 * wait for the cron drain. Jobs are leased, so this never double-runs work with the cron worker.
 * Follow-up polls are scheduled ~5 s ahead, so loop until the attempt settles or the budget ends.
 */
export async function driveExecution(attemptId: string, budgetMs = 50_000) {
  const t0 = Date.now();
  const handlers = { [EXECUTE_JOB]: executeJobHandler(adminRepo, opsStore) };
  try {
    while (Date.now() - t0 < budgetMs) {
      await runJobs(opsStore(), handlers, { budgetMs: Math.max(1000, budgetMs - (Date.now() - t0)), limit: 3 });
      const a = await adminRepo().getAttempt(attemptId);
      if (!a || (a.status !== "queued" && a.status !== "executing")) return;
      await new Promise((r) => setTimeout(r, 2500));
    }
  } catch (e) {
    log("error", { op: "assessment.drive", entity: `attempt:${attemptId}`, status: "error", error_class: "infrastructure", error: (e as Error).message });
  }
}
