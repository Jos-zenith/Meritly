/**
 * Code assessments (Backend, AI/ML): asynchronous lifecycle on top of Persona 03's attempts and jobs.
 *
 *   issue      attempt pinned to (assessment, version, suite, dataset, grading, executor)
 *   submit     issued -> queued (answer stored first) + durable job; HTTP 202
 *   execute    worker: queued -> executing; submit to the executor; PERSIST tickets; poll
 *   pending    still running after the poll budget -> follow-up job (no re-execution on restart)
 *   grade      pinned suite evaluates outputs on Meritly's side (expected values never leave it)
 *   record     student-safe grade + feedback + evidence + server-only raw outcomes, atomically
 *   infra      provider outage/timeout/internal error -> job retry with backoff; exhausted or
 *              non-retryable -> grading_failed (never a student failure); the student can retry
 *              the SAME attempt (requeue), which does not consume a new attempt
 */
import "server-only";
import crypto from "node:crypto";
import type { OpsStore, Repo } from "@/lib/db/repo";
import type { Attempt, Job } from "@/lib/db/types";
import { DomainError, log } from "@/lib/obs/log";
import { deriveHiddenSeeds, commitment, ATTEMPT_TTL_HOURS } from "@/lib/services/attempts";
import { getVersion, latestPublished } from "./registry";
import { evidenceFromGrade } from "./evidence";
import { buildFeedback } from "./feedback";
import { InfrastructureFailure, type AssessmentVersion, type DeterministicGrade } from "./types";
import type { ExecJob, ExecResult, Executor, Ticket } from "./executors/types";
import { Judge0Executor, judge0ConfigFromEnv } from "./executors/judge0";
import { LocalPythonExecutor, localExecutorAllowed } from "./executors/local";
import * as OrderApi from "./private/order-api";
import * as Fraud from "./private/fraud";

export const EXECUTE_JOB = "assessment.execute";
export const MAX_CODE_BYTES = 65_536;
const CODE_SEEDS = 2;

interface CodeSuite {
  buildJobs(code: string, seeds: number[], limits: AssessmentVersion["limits"]): ExecJob[];
  grade(seeds: number[], results: ExecResult[], executor: string, at: string): { grade: DeterministicGrade; raw?: Record<string, unknown> };
}
const SUITES: Record<string, CodeSuite> = {
  "be.order_api@1.0.0": { buildJobs: OrderApi.buildJobs, grade: (s, r, e, at) => ({ grade: OrderApi.gradeOrderApi(s, r, e, at) }) },
  "ml.fraud_imbalanced@1.0.0": { buildJobs: Fraud.buildJobs, grade: (s, r, e, at) => Fraud.gradeFraud(s, r, e, at) },
};
const suiteOf = (v: AssessmentVersion) => SUITES[`${v.assessment_id}@${v.version}`];

let injected: Executor | null = null;
/** Tests inject an executor (e.g. a fake Judge0 or the local one). */
export function setExecutorForTests(e: Executor | null) { injected = e; }

export function executorFor(v: AssessmentVersion): Executor | null {
  if (injected) return injected;
  const cfg = judge0ConfigFromEnv();
  if (v.language?.judge0_instance && cfg[v.language.judge0_instance]) return new Judge0Executor(cfg);
  if (localExecutorAllowed()) return new LocalPythonExecutor();
  return null;
}

/** Whether this deployment can run a code assessment (shown honestly on the page; no fake runs). */
export function executionAvailable(v: AssessmentVersion): boolean {
  if (injected) return true;
  const cfg = judge0ConfigFromEnv();
  return !!(v.language?.judge0_instance && cfg[v.language.judge0_instance]) || localExecutorAllowed();
}

export function pinned(a: Attempt): AssessmentVersion {
  const v = a.assessment_id && a.assessment_version ? getVersion(a.assessment_id, a.assessment_version) : null;
  if (!v || !suiteOf(v)) throw new InfrastructureFailure("invalid_assessment_version", `assessment ${a.assessment_id}@${a.assessment_version} unavailable`, false);
  return v;
}

export async function startCodeAttempt(repo: Repo, userId: string, assessmentId: string, now = new Date()): Promise<{ attempt: Attempt; version: AssessmentVersion }> {
  const v = latestPublished(assessmentId);
  if (!v || v.kind !== "code" || !suiteOf(v)) throw new DomainError("not_found", "assessment_not_found", "Unknown assessment.");
  const at = now.toISOString();
  const open = await repo.findOpenAttempt(userId, v.assessment_id, null, at);
  if (open && open.assessment_version) return { attempt: open, version: getVersion(open.assessment_id!, open.assessment_version) ?? v };
  const id = crypto.randomUUID();
  const attempt = await repo.createAttempt({
    id, user_id: userId, task_id: v.assessment_id, kind: "code", project_id: null, variant_seed: 0,
    hidden_seed_commitment: commitment(id, deriveHiddenSeeds(id, undefined, CODE_SEEDS)), expires_at: new Date(now.getTime() + ATTEMPT_TTL_HOURS * 3_600_000).toISOString(),
    assessment_id: v.assessment_id, assessment_version: v.version, suite_version: v.suite_version, dataset_version: v.dataset_version, grading_version: v.grading.version, executor: v.executor,
  });
  return { attempt, version: v };
}

export type AttemptView = { status: Attempt["status"]; submissionId: string | null; message: string | null };

export function viewOf(a: Attempt): AttemptView {
  const message = a.status === "grading_failed" ? "Your code is saved. Running it hit a technical problem on our side (not your code). Submit again to retry this same attempt."
    : a.status === "queued" || a.status === "executing" ? "Running your code on the hidden sessions..." : null;
  return { status: a.status, submissionId: a.submission_id, message };
}

export async function submitCode(repo: Repo, ops: OpsStore, userId: string, attemptId: string, code: string, now = new Date()): Promise<AttemptView> {
  const a = await repo.getAttempt(attemptId);
  if (!a || a.user_id !== userId || a.kind !== "code") throw new DomainError("not_found", "attempt_not_found", "This attempt was not found. Reload the assessment.");
  const v = pinned(a);
  if (a.status === "graded" || a.status === "queued" || a.status === "executing") return viewOf(a);
  if (!executorFor(v)) throw new DomainError("infrastructure", "execution_unavailable", "Code execution is not available on this deployment yet, so nothing was submitted and your attempt is unchanged.");
  const at = now.toISOString();
  let queued: Attempt | null;
  if (a.status === "grading_failed") queued = await repo.requeueAttempt(a.id, userId, at);
  else {
    if (!code.trim()) throw new DomainError("validation", "empty_code", "Submit some code.");
    if (Buffer.byteLength(code) > MAX_CODE_BYTES) throw new DomainError("validation", "code_too_large", `Code is larger than ${MAX_CODE_BYTES / 1024} KB.`);
    if (a.expires_at <= at) throw new DomainError("conflict", "attempt_expired", "This attempt expired. Reload the assessment.");
    queued = await repo.queueAttempt(a.id, userId, code, crypto.createHash("sha256").update(code).digest("hex"), at);
  }
  if (!queued) return viewOf((await repo.getAttempt(a.id))!);
  await ops.enqueueJob(EXECUTE_JOB, { attempt_id: a.id }, { idempotencyKey: `${EXECUTE_JOB}:${a.id}:${queued.grading_runs}:start`, maxAttempts: 6 });
  return viewOf(queued);
}

type ExecState = { executor: string; tickets: Ticket[]; submitted_at: string; polls: number };

/**
 * Worker step for one attempt (ELEVATED repo). Returns "pending" when results are not ready within
 * the poll budget (the caller schedules a follow-up). Throws a retryable InfrastructureFailure for
 * provider trouble; records grading_failed for non-retryable trouble.
 */
export async function executeAttempt(admin: Repo, attemptId: string, opts: { pollBudgetMs?: number; now?: () => Date; sleep?: (ms: number) => Promise<void> } = {}): Promise<"graded" | "pending" | "skipped" | "failed"> {
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let a = await admin.getAttempt(attemptId);
  if (!a || a.kind !== "code" || a.status === "graded") return "skipped";
  if (a.status === "queued") a = await admin.startExecution(a.id, now().toISOString());
  if (!a || a.status !== "executing") return "skipped";
  let v: AssessmentVersion;
  try { v = pinned(a); } catch (e) { await admin.markGradingFailed(a.id, (e as Error).message, now().toISOString()); return "failed"; }
  const executor = executorFor(v);
  if (!executor) { await admin.markGradingFailed(a.id, "no execution provider configured", now().toISOString()); return "failed"; }
  const seeds = deriveHiddenSeeds(a.id, undefined, CODE_SEEDS);
  if (commitment(a.id, seeds) !== a.hidden_seed_commitment) { await admin.markGradingFailed(a.id, "hidden seed commitment mismatch (SEED_SECRET changed)", now().toISOString()); return "failed"; }
  const suite = suiteOf(v);
  const jobs = suite.buildJobs(a.answer!, seeds, v.limits);
  const limits = Object.fromEntries(jobs.map((j) => [j.id, j.limits]));
  let state = a.execution_state as ExecState | null;
  const t0 = Date.now();
  try {
    if (!state?.tickets?.length || state.executor !== executor.name || executor.name === "local-python") {
      const tickets = await executor.submit(jobs);
      state = { executor: executor.name, tickets, submitted_at: now().toISOString(), polls: 0 };
      await admin.saveExecutionState(a.id, state, now().toISOString()); // persisted BEFORE polling
    }
    const done: ExecResult[] = [];
    let pending = state.tickets;
    let wait = executor.name === "local-python" ? 0 : 1000;
    while (pending.length && Date.now() - t0 < (opts.pollBudgetMs ?? 40_000)) {
      if (wait) await sleep(wait);
      const r = await executor.poll(pending, limits);
      done.push(...r.done);
      pending = r.pending;
      state.polls++;
      wait = Math.min(3000, Math.round((wait || 500) * 1.5));
    }
    if (pending.length) {
      // Keep ALL tickets: finished results stay retrievable by token, so the next step re-polls them
      // instead of re-executing anything.
      await admin.saveExecutionState(a.id, state, now().toISOString());
      return "pending";
    }
    const { grade, raw } = suite.grade(seeds, done, executor.name, now().toISOString());
    const feedback = buildFeedback(grade);
    const evidence = evidenceFromGrade(grade, { attemptId: a.id, sourceKind: "code" });
    await admin.recordGraded(a.user_id, a.id, { user_id: a.user_id, task_id: v.assessment_id, kind: "code", variant_seed: 0, answer: a.answer!, grading: { kind: "code", assessment: grade, feedback }, meta: { attempt_id: a.id } }, evidence, {
      assessment_id: v.assessment_id, assessment_version: v.version, suite_version: v.suite_version, dataset_version: v.dataset_version, grading_version: v.grading.version,
      executor: executor.name, score: grade.score, passed: grade.passed, dimensions: grade.dimensions,
      raw_outcomes: { executions: done.map((d) => ({ id: d.id, verdict: d.verdict, time_ms: d.time_ms, memory_kb: d.memory_kb, provider_ref: d.provider_ref, provider_status: d.provider_status, stderr_head: d.stderr.slice(0, 500) })), ...(raw ? { metrics: raw } : {}) },
      execution_meta: { executor: executor.name, executions: done.length, polls: state.polls, duration_ms: Date.now() - t0 },
    });
    log("info", { op: "assessment.graded", entity: `attempt:${a.id}`, status: "graded", provider: executor.name, duration_ms: Date.now() - t0, retry: a.grading_runs });
    return "graded";
  } catch (e) {
    const f = e instanceof InfrastructureFailure ? e : new InfrastructureFailure("internal_grading_error", (e as Error).message, false);
    log("error", { op: "assessment.execute", entity: `attempt:${a.id}`, status: f.retryable ? "retry" : "failed", error_class: "infrastructure", error: f.message, provider: executor.name });
    if (!f.retryable) { await admin.markGradingFailed(a.id, `${f.kind}: ${f.message}`, now().toISOString()); return "failed"; }
    throw f;
  }
}

/** Job handler: one step; schedules a follow-up poll when pending; marks grading_failed when retries run out. */
export function executeJobHandler(admin: () => Repo, ops: () => OpsStore) {
  return async (job: Job) => {
    const id = String(job.payload.attempt_id ?? "");
    try {
      const r = await executeAttempt(admin(), id);
      if (r === "pending") await ops().enqueueJob(EXECUTE_JOB, { attempt_id: id }, { idempotencyKey: `${EXECUTE_JOB}:${id}:poll:${job.id}`, runAfter: new Date(Date.now() + 5000).toISOString(), maxAttempts: 6 });
    } catch (e) {
      if (job.attempts >= job.max_attempts) await admin().markGradingFailed(id, `execution retries exhausted: ${(e as Error).message}`, new Date().toISOString());
      throw e;
    }
  };
}
