/**
 * Durable job runner over OpsStore (Postgres `jobs` + claim_jobs/complete_job/fail_job in Supabase
 * mode, the same semantics in the local store).
 *
 *   lease      a claimed job is invisible to other workers until its lease expires
 *   crash      an expired lease makes the job claimable again (counts as an attempt)
 *   retry      fail_job -> exponential backoff (30 s x 2^attempts, max 1 h)
 *   dead       after max_attempts the job is dead-lettered: visible in GET /api/jobs/drain?status=dead
 *              and requeued manually (see docs/backend/OPERATIONS.md)
 *   budget     stops claiming new jobs when the time budget is used (serverless limits)
 * Handlers must be idempotent: a job can run more than once.
 */
import crypto from "node:crypto";
import type { OpsStore } from "@/lib/db/repo";
import type { Job } from "@/lib/db/types";
import { log } from "@/lib/obs/log";

export type JobHandler = (job: Job) => Promise<void>;

export interface RunReport { worker: string; claimed: number; succeeded: number; failed: number; dead: number; stopped_for_budget: boolean }

export async function runJobs(ops: OpsStore, handlers: Record<string, JobHandler>, opts: { limit?: number; leaseSeconds?: number; budgetMs?: number; worker?: string } = {}): Promise<RunReport> {
  const worker = opts.worker ?? `w-${crypto.randomUUID().slice(0, 8)}`;
  const budget = opts.budgetMs ?? 45_000;
  const t0 = Date.now();
  const report: RunReport = { worker, claimed: 0, succeeded: 0, failed: 0, dead: 0, stopped_for_budget: false };
  const kinds = Object.keys(handlers);
  while (Date.now() - t0 < budget) {
    const jobs = await ops.claimJobs(kinds, Math.min(opts.limit ?? 10, 10), opts.leaseSeconds ?? 120, worker);
    if (!jobs.length) break;
    report.claimed += jobs.length;
    for (const job of jobs) {
      const s = Date.now();
      try {
        await handlers[job.kind](job);
        await ops.completeJob(job.id, worker);
        report.succeeded++;
        log("info", { op: `job.${job.kind}`, entity: `job:${job.id}`, status: "succeeded", retry: job.attempts, duration_ms: Date.now() - s });
      } catch (e) {
        const r = await ops.failJob(job.id, worker, (e as Error).message);
        if (r === "dead") report.dead++; else report.failed++;
        log("error", { op: `job.${job.kind}`, entity: `job:${job.id}`, status: r, retry: job.attempts, error_class: "infrastructure", error: (e as Error).message, duration_ms: Date.now() - s });
      }
    }
    if (Date.now() - t0 >= budget) report.stopped_for_budget = true;
  }
  return report;
}
