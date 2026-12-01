/**
 * SQL assessment attempts (QuickKart). Lifecycle (Persona 03) + engine (Persona 04):
 *
 *   issue    page load -> attempt PINNED to (assessment id, version, suite, dataset, grading rules);
 *            visible seed chosen by the server; hidden seeds = HMAC(SEED_SECRET, attempt id)
 *   submit   issued -> grading: the answer is stored BEFORE grading starts
 *   grade    the PINNED version's hidden suite on sql.js (never "latest")
 *   record   student-safe grading + evidence (with provenance) + server-only raw result +
 *            attempt=graded, in one transaction (record_submission_v2)
 *   failure  runner/infrastructure fault -> grading_failed + retry job; never a student failure
 *   replay   a graded attempt returns its submission (idempotent); concurrent submit -> 409
 */
import "server-only";
import crypto from "node:crypto";
import { nodeRunner } from "@/lib/grader/runner-node";
import { gradeSqlTask, studentSafe } from "@/lib/grader/harness";
import { SQL_TASKS, COMPETENCY_LABELS } from "@/lib/tasks/catalog";
import type { OpsStore, Repo } from "@/lib/db/repo";
import type { Attempt } from "@/lib/db/types";
import { isProduction } from "@/lib/db/local";
import { DomainError, log } from "@/lib/obs/log";
import type { SqlRunner } from "@/lib/grader/types";
import { getVersion, resolveAssessment } from "@/lib/assessment/registry";
import { gradable, gradeFromSql } from "@/lib/assessment/private/quickkart";
import { evidenceFromGrade } from "@/lib/assessment/evidence";
import { buildFeedback } from "@/lib/assessment/feedback";

export const ATTEMPT_TTL_HOURS = 24;
/** A 'grading' attempt untouched this long is presumed crashed and becomes retryable. */
export const STALE_GRADING_MS = 2 * 60_000;
export const RETRY_JOB = "grading.retry";

const DEV_SECRET = "meritly-dev-seed-secret-not-for-production";

/** SEED_SECRET is mandatory in production: without it hidden datasets would be predictable. */
export function seedSecret(): string {
  const s = process.env.SEED_SECRET;
  if (s && s.length >= 32) return s;
  if (isProduction()) throw new DomainError("config", "seed_secret_missing", "Grading is not configured on this deployment (SEED_SECRET).");
  return s || DEV_SECRET;
}

export function deriveHiddenSeeds(attemptId: string, secret = seedSecret(), n = 3): number[] {
  return Array.from({ length: n }, (_, i) => 1 + (crypto.createHmac("sha256", secret).update(`hidden:${attemptId}:${i}`).digest().readUInt32BE(0) % 2_000_000_000));
}

export const commitment = (attemptId: string, seeds: number[]) => crypto.createHash("sha256").update(`${attemptId}:${seeds.join(",")}`).digest("hex");
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export async function issueAttempt(repo: Repo, userId: string, taskId: string, project: { id: string; variant_seed: number } | null, now = new Date()): Promise<Attempt> {
  const version = SQL_TASKS[taskId] ? resolveAssessment(taskId) : null;
  if (!version) throw new DomainError("not_found", "task_not_found", "Unknown task.");
  const at = now.toISOString();
  const open = await repo.findOpenAttempt(userId, taskId, project?.id ?? null, at);
  if (open) return open;
  const id = crypto.randomUUID();
  const seeds = deriveHiddenSeeds(id);
  return repo.createAttempt({
    id, user_id: userId, task_id: taskId, kind: project ? "project" : "sql", project_id: project?.id ?? null,
    variant_seed: project?.variant_seed ?? crypto.randomInt(1, 2_000_000_000),
    hidden_seed_commitment: commitment(id, seeds),
    expires_at: new Date(now.getTime() + ATTEMPT_TTL_HOURS * 3_600_000).toISOString(),
    assessment_id: version.assessment_id, assessment_version: version.version, suite_version: version.suite_version, dataset_version: version.dataset_version,
    grading_version: version.grading.version, executor: version.executor,
  });
}

export interface SubmitResult { submissionId: string; replay: boolean }

/** The version an attempt was issued under (legacy 0003 attempts without pins map to the task's v1). */
function pinnedVersion(a: Attempt) {
  const v = a.assessment_id && a.assessment_version ? getVersion(a.assessment_id, a.assessment_version) : resolveAssessment(a.task_id);
  if (!v) throw new DomainError("internal", "invalid_assessment_version", `Assessment version ${a.assessment_id}@${a.assessment_version} is not available.`);
  return v;
}

/** Grade a stored answer with the attempt's pinned version and record it atomically. Infrastructure faults throw. */
async function gradeAndRecord(repo: Repo, a: Attempt, runner: SqlRunner): Promise<string> {
  const version = pinnedVersion(a);
  const seeds = deriveHiddenSeeds(a.id);
  if (commitment(a.id, seeds) !== a.hidden_seed_commitment) throw new Error("hidden seed commitment mismatch (SEED_SECRET changed since issue)");
  const raw = await gradeSqlTask(gradable(a.task_id), a.answer!, a.variant_seed, runner, { hiddenSeeds: seeds });
  const grade = gradeFromSql(a.task_id, raw);
  const kind = a.kind === "project" ? "project" : "sql";
  const evidence = raw.guard_error ? [] : evidenceFromGrade(grade, { attemptId: a.id, sourceKind: kind });
  const safe = { ...studentSafe(raw), assessment: grade, feedback: buildFeedback(grade, COMPETENCY_LABELS) };
  const meta = { attempt_id: a.id, ...(a.project_id ? { project_id: a.project_id } : {}) };
  return repo.recordGraded(a.user_id, a.id, { user_id: a.user_id, task_id: a.task_id, kind, variant_seed: a.variant_seed, answer: a.answer!, grading: safe, meta }, evidence, {
    assessment_id: version.assessment_id, assessment_version: version.version, suite_version: version.suite_version, dataset_version: version.dataset_version,
    grading_version: version.grading.version, executor: "sqljs", score: grade.score, passed: grade.passed, dimensions: grade.dimensions,
    raw_outcomes: { hidden_seeds: raw.hidden_seeds, tests: raw.tests, guard_error: raw.guard_error, engine_version: raw.engine_version }, execution_meta: { variant_seed: a.variant_seed },
  });
}

export async function submitAttempt(repo: Repo, ops: OpsStore, userId: string, attemptId: string, sql: string, opts: { runner?: SqlRunner; now?: () => Date; requestId?: string } = {}): Promise<SubmitResult> {
  const now = opts.now ?? (() => new Date());
  const a = await repo.getAttempt(attemptId);
  if (!a || a.user_id !== userId || a.kind === "code") throw new DomainError("not_found", "attempt_not_found", "This attempt was not found. Reload the task.");
  if (a.status === "graded") return { submissionId: a.submission_id!, replay: true };
  if (a.status === "grading") throw new DomainError("conflict", "grading_in_progress", "This attempt is already being graded.");
  if (a.status === "grading_failed") {
    // Self-service retry of the STORED answer (the new text is ignored: the attempt's answer is fixed).
    try {
      if ((await retryAttempt(repo, a.id, { runner: opts.runner, now })) === "graded") {
        const cur = await repo.getAttempt(a.id);
        return { submissionId: cur!.submission_id!, replay: true };
      }
    } catch { /* fall through: still failing */ }
    throw new DomainError("infrastructure", "grading_delayed", "Your answer is saved. Grading hit a technical problem and is being retried; check your results shortly.");
  }
  if (a.expires_at <= now().toISOString()) throw new DomainError("conflict", "attempt_expired", "This attempt expired. Reload the task to get a fresh dataset.");

  const started = await repo.beginGrading(a.id, userId, sql, sha(sql), pinnedVersion(a).suite_version, now().toISOString());
  if (!started) {
    const cur = await repo.getAttempt(a.id);
    if (cur?.status === "graded") return { submissionId: cur.submission_id!, replay: true };
    throw new DomainError("conflict", "grading_in_progress", "This attempt is already being graded.");
  }
  try {
    const id = await gradeAndRecord(repo, started, opts.runner ?? nodeRunner);
    log("info", { op: "attempt.graded", request_id: opts.requestId, actor: userId, entity: `attempt:${a.id}`, status: "graded" });
    return { submissionId: id, replay: false };
  } catch (e) {
    const msg = (e as Error).message;
    await repo.markGradingFailed(a.id, msg, now().toISOString());
    await ops.enqueueJob(RETRY_JOB, { attempt_id: a.id }, { idempotencyKey: `${RETRY_JOB}:${a.id}:${started.grading_runs}`, maxAttempts: 5 });
    log("error", { op: "attempt.grading_failed", request_id: opts.requestId, actor: userId, entity: `attempt:${a.id}`, error_class: "infrastructure", error: msg });
    throw new DomainError("infrastructure", "grading_delayed", "Your answer is saved. Grading hit a technical problem and will be retried automatically; check your results shortly.");
  }
}

/** Worker: regrade a failed or stale SQL attempt from its stored answer. */
export async function retryAttempt(repo: Repo, attemptId: string, opts: { runner?: SqlRunner; now?: () => Date } = {}): Promise<"graded" | "skipped"> {
  const now = opts.now ?? (() => new Date());
  const resumed = await repo.resumeGrading(attemptId, new Date(now().getTime() - STALE_GRADING_MS).toISOString(), now().toISOString());
  if (!resumed || resumed.kind === "code") return "skipped";
  try {
    await gradeAndRecord(repo, resumed, opts.runner ?? nodeRunner);
    return "graded";
  } catch (e) {
    await repo.markGradingFailed(attemptId, (e as Error).message, now().toISOString());
    throw e;
  }
}
