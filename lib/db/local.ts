/**
 * Local JSON-file store (.data/db.json). Used when Supabase is not configured: development,
 * tests and the zero-setup demo. It mirrors the Supabase guarantees in code: every multi-row
 * operation runs in one serialised read-modify-write (all or nothing), evidence is append-only,
 * attempts follow the same status transitions, and job leasing matches claim_jobs().
 * It refuses to run in production (Vercel's filesystem is per-instance and ephemeral).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { EvidenceRow } from "@/lib/engine/types";
import type { CallLogEntry, LlmStore } from "@/lib/llm/store";
import type { OpsStore, Repo } from "./repo";
import type { AssessmentResultRecord, Attempt, Entitlement, Job, NewAttempt, NewEvidence, NewSubmission, PassportEventType, PassportShare, Payment, PaymentEvent, Profile, RoadmapRow, Submission, VivaSession, AiEvaluation, NewAiEvaluation, EvidenceEvent } from "./types";

interface DB {
  profiles: Profile[];
  submissions: Submission[];
  evidence: EvidenceRow[];
  viva_sessions: VivaSession[];
  roadmaps: RoadmapRow[];
  llm_cache: Record<string, { response: unknown; model: string; created_at: string }>;
  llm_calls: CallLogEntry[];
  attempts: Attempt[];
  passport_shares: PassportShare[];
  passport_events: { id: number; share_id: string | null; user_id: string; event: PassportEventType; at: string }[];
  entitlements: Entitlement[];
  payments: Payment[];
  payment_events: PaymentEvent[];
  jobs: Job[];
  erasure_log: { subject_hash: string; requested_at: string; counts: Record<string, number> }[];
  ai_evaluations: AiEvaluation[];
  evidence_events: EvidenceEvent[];
  assessment_results: (AssessmentResultRecord & { id: string; attempt_id: string | null; submission_id: string; user_id: string; created_at: string })[];
  seq: number;
}

const empty = (): DB => ({ profiles: [], submissions: [], evidence: [], viva_sessions: [], roadmaps: [], llm_cache: {}, llm_calls: [], attempts: [], passport_shares: [], passport_events: [], entitlements: [], payments: [], payment_events: [], jobs: [], erasure_log: [], assessment_results: [], ai_evaluations: [], evidence_events: [], seq: 0 });

export const isProduction = () => (process.env.VERCEL_ENV === "production" || process.env.MERITLY_ENV === "production") && process.env.MERITLY_ALLOW_EPHEMERAL_STORE !== "1";

const dir = () => process.env.LOCAL_DB_DIR || (process.env.VERCEL ? "/tmp/.data" : path.join(process.cwd(), ".data"));
const file = () => path.join(dir(), "db.json");

export class StoreError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

let chain: Promise<unknown> = Promise.resolve();
/** Mirrors the 0006 trigger: an exact repeat of (user, competency, submission, kind, level, outcome) is skipped. */
function pushEvidence(db: DB, rows: EvidenceRow[]) {
  for (const r of rows) {
    if (r.source_submission && db.evidence.some((e) => e.user_id === r.user_id && e.competency === r.competency && e.source_submission === r.source_submission && e.source_kind === r.source_kind && e.level === r.level && e.outcome === r.outcome)) continue;
    db.evidence.push(r);
  }
}

function read(): DB {
  try { return { ...empty(), ...JSON.parse(fs.readFileSync(file(), "utf8")) }; } catch { return empty(); }
}
function write(db: DB) {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = file() + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db));
  // Windows: antivirus/indexers briefly lock a freshly written file and rename fails with
  // EPERM/EBUSY/EACCES. Retry with short backoff (as graceful-fs does) before giving up.
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file()); return; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 10 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
}
/** Serialised read-modify-write: if fn throws, nothing is written (atomic). */
function tx<T>(fn: (db: DB) => T): Promise<T> {
  const run = chain.then(() => {
    const db = read();
    const out = fn(db);
    write(db);
    return out;
  });
  chain = run.catch(() => undefined);
  return run;
}

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const clone = <T>(x: T): T => structuredClone(x);

const LEVELS = new Set([0, 1, 2, 3]);
const OUTCOMES = new Set(["claimed", "passed", "failed", "verified"]);
function checkEvidence(r: NewEvidence) {
  if (!LEVELS.has(r.level) || !OUTCOMES.has(r.outcome) || !r.competency) throw new StoreError("check_violation", `invalid evidence row for ${r.competency}`);
}

export class LocalRepo implements Repo, OpsStore {
  constructor() {
    if (isProduction()) throw new StoreError("config", "The local file store is not allowed in production: configure Supabase (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY).");
  }

  // ---------------------------------------------------------------- profiles
  async getProfile(id: string) { return read().profiles.find((p) => p.id === id) ?? null; }
  async getProfileByHandle(h: string) { return read().profiles.find((p) => p.handle === h) ?? null; }
  async upsertProfile(p: Profile) {
    return tx((db) => {
      if (db.profiles.some((x) => x.handle === p.handle && x.id !== p.id)) throw new StoreError("unique_violation", "handle_taken");
      db.profiles = [...db.profiles.filter((x) => x.id !== p.id), p];
      return p;
    });
  }

  // ---------------------------------------------------------------- submissions + evidence
  async insertSubmission(s: NewSubmission & { id?: string; created_at?: string }) {
    return tx((db) => {
      const row: Submission = { ...s, id: s.id ?? uuid(), created_at: s.created_at ?? now() };
      db.submissions.push(row);
      return row;
    });
  }
  async updateSubmission(id: string, patch: Partial<Pick<Submission, "meta">>) {
    await tx((db) => {
      const s = db.submissions.find((x) => x.id === id);
      if (s && patch.meta) s.meta = patch.meta;
    });
  }
  async getSubmission(id: string) { return read().submissions.find((s) => s.id === id) ?? null; }
  async listSubmissions(userId: string) { return read().submissions.filter((s) => s.user_id === userId).sort((a, b) => b.created_at.localeCompare(a.created_at)); }

  async appendEvidence(userId: string, rows: NewEvidence[]) {
    return tx((db) => {
      rows.forEach(checkEvidence);
      const out = rows.map((r) => ({ ...r, id: uuid(), user_id: userId }));
      pushEvidence(db, out);
      return out;
    });
  }
  async listEvidence(userId: string) { return read().evidence.filter((e) => e.user_id === userId); }

  async recordSubmission(owner: string, attemptId: string | null, sub: NewSubmission, evidence: NewEvidence[]) {
    return tx((db) => {
      const a = attemptId ? db.attempts.find((x) => x.id === attemptId) : null;
      if (attemptId) {
        if (!a || a.user_id !== owner) throw new StoreError("attempt_not_found", "attempt_not_found");
        if (a.status === "graded") return a.submission_id!;
        if (a.status !== "grading" && a.status !== "grading_failed") throw new StoreError("attempt_state", `attempt_state:${a.status}`);
      }
      evidence.forEach(checkEvidence);
      const sid = uuid();
      const at = now();
      db.submissions.push({ ...sub, user_id: owner, id: sid, created_at: at });
      pushEvidence(db, evidence.map((r) => ({ ...r, id: uuid(), user_id: owner, source_submission: sid })));
      if (a) Object.assign(a, { status: "graded", submission_id: sid, graded_at: at, updated_at: at, last_error: null });
      return sid;
    });
  }

  // ---------------------------------------------------------------- attempts
  async createAttempt(n: NewAttempt) {
    return tx((db) => {
      const at = now();
      const row: Attempt = { ...n, execution_state: null, status: "issued", answer: null, answer_sha256: null, submission_id: null, grader_version: null, grading_runs: 0, last_error: null, issued_at: at, submitted_at: null, graded_at: null, updated_at: at };
      db.attempts.push(row);
      return clone(row);
    });
  }
  async getAttempt(id: string) { return read().attempts.find((a) => a.id === id) ?? null; }
  async findOpenAttempt(userId: string, taskId: string, projectId: string | null, at: string) {
    return read().attempts.filter((a) => a.user_id === userId && a.task_id === taskId && a.project_id === projectId && a.status === "issued" && a.expires_at > at)
      .sort((a, b) => b.issued_at.localeCompare(a.issued_at))[0] ?? null;
  }
  async beginGrading(id: string, owner: string, answer: string, answerSha: string, graderVersion: string, at: string) {
    return tx((db) => {
      const a = db.attempts.find((x) => x.id === id && x.user_id === owner && x.status === "issued" && x.expires_at > at);
      if (!a) return null;
      Object.assign(a, { status: "grading", answer, answer_sha256: answerSha, grader_version: graderVersion, submitted_at: at, updated_at: at, grading_runs: a.grading_runs + 1 });
      return clone(a);
    });
  }
  async resumeGrading(id: string, staleBefore: string, at: string) {
    return tx((db) => {
      const a = db.attempts.find((x) => x.id === id && (x.status === "grading_failed" || (x.status === "grading" && x.updated_at < staleBefore)));
      if (!a) return null;
      Object.assign(a, { status: "grading", updated_at: at, grading_runs: a.grading_runs + 1 });
      return clone(a);
    });
  }
  async markGradingFailed(id: string, error: string, at: string) {
    await tx((db) => {
      const a = db.attempts.find((x) => x.id === id && (x.status === "grading" || x.status === "executing" || x.status === "queued"));
      if (a) Object.assign(a, { status: "grading_failed", last_error: error.slice(0, 2000), updated_at: at });
    });
  }
  async queueAttempt(id: string, owner: string, answer: string, answerSha: string, at: string) {
    return tx((db) => {
      const a = db.attempts.find((x) => x.id === id && x.user_id === owner && x.status === "issued" && x.expires_at > at);
      if (!a) return null;
      Object.assign(a, { status: "queued", answer, answer_sha256: answerSha, submitted_at: at, updated_at: at });
      return clone(a);
    });
  }
  async requeueAttempt(id: string, owner: string, at: string) {
    return tx((db) => {
      const a = db.attempts.find((x) => x.id === id && x.user_id === owner && x.status === "grading_failed");
      if (!a) return null;
      Object.assign(a, { status: "queued", execution_state: null, updated_at: at });
      return clone(a);
    });
  }
  async startExecution(id: string, at: string) {
    return tx((db) => {
      const a = db.attempts.find((x) => x.id === id && x.status === "queued");
      if (!a) return null;
      Object.assign(a, { status: "executing", grading_runs: a.grading_runs + 1, updated_at: at });
      return clone(a);
    });
  }
  async saveExecutionState(id: string, state: Record<string, unknown>, at: string) {
    await tx((db) => {
      const a = db.attempts.find((x) => x.id === id && x.status === "executing");
      if (a) Object.assign(a, { execution_state: state, updated_at: at });
    });
  }
  async recordGraded(owner: string, attemptId: string | null, sub: NewSubmission, evidence: NewEvidence[], result: AssessmentResultRecord | null) {
    return tx((db) => {
      const a = attemptId ? db.attempts.find((x) => x.id === attemptId) : null;
      if (attemptId) {
        if (!a || a.user_id !== owner) throw new StoreError("attempt_not_found", "attempt_not_found");
        if (a.status === "graded") return a.submission_id!;
        if (!["grading", "executing", "grading_failed"].includes(a.status)) throw new StoreError("attempt_state", "attempt_state:" + a.status);
      }
      evidence.forEach(checkEvidence);
      if (result && !(result.score >= 0 && result.score <= 100)) throw new StoreError("check_violation", "score out of range");
      const sid = uuid();
      const at = now();
      db.submissions.push({ ...sub, user_id: owner, id: sid, created_at: at });
      pushEvidence(db, evidence.map((r) => ({ ...r, id: uuid(), user_id: owner, source_submission: sid })));
      if (result) db.assessment_results.push({ ...result, id: uuid(), attempt_id: attemptId, submission_id: sid, user_id: owner, created_at: at });
      if (a) Object.assign(a, { status: "graded", submission_id: sid, graded_at: at, updated_at: at, last_error: null });
      return sid;
    });
  }
  /** Server-only raw results (tests and operations). */
  async listAssessmentResults(userId: string) { return read().assessment_results.filter((r) => r.user_id === userId); }
  async listEvidenceEvents(userId: string) { return read().evidence_events.filter((e) => e.user_id === userId).sort((a, b) => a.created_at.localeCompare(b.created_at)); }
  async appendEvidenceEvent(e: Omit<EvidenceEvent, "id" | "created_at">) {
    return tx((db) => {
      if (!db.evidence.some((x) => x.id === e.evidence_id && x.user_id === e.user_id)) throw new StoreError("forbidden", "evidence event user does not match the evidence row");
      if (!/^(system|(reviewer|operator):[A-Za-z0-9_.@ -]{1,80})$/.test(e.actor)) throw new StoreError("forbidden", "invalid actor");
      const row: EvidenceEvent = { ...e, id: uuid(), created_at: new Date().toISOString() };
      db.evidence_events.push(row);
      return row;
    });
  }
  async insertAiEvaluation(e: NewAiEvaluation) {
    return tx((db) => { const row: AiEvaluation = { ...e, id: uuid(), created_at: new Date().toISOString() }; db.ai_evaluations.push(row); return row; });
  }
  async listAiEvaluations(userId: string, targetId?: string) { return read().ai_evaluations.filter((r) => r.user_id === userId && (!targetId || r.target_id === targetId)).sort((a, b) => b.created_at.localeCompare(a.created_at)); }
  async listRetryableAttempts(staleBefore: string, limit: number) {
    return read().attempts.filter((a) => a.status === "grading_failed" || (a.status === "grading" && a.updated_at < staleBefore)).slice(0, limit);
  }

  // ---------------------------------------------------------------- viva
  async createViva(v: Omit<VivaSession, "id" | "created_at">) {
    return tx((db) => {
      const open = db.viva_sessions.find((x) => x.submission_id === v.submission_id && !x.result);
      if (open) return open; // one open viva per submission (unique index in Postgres)
      const row = { ...v, id: uuid(), created_at: now() };
      db.viva_sessions.push(row);
      return row;
    });
  }
  async updateViva(id: string, patch: Partial<Pick<VivaSession, "turns">>) {
    await tx((db) => {
      const v = db.viva_sessions.find((x) => x.id === id);
      if (v && !v.result && patch.turns) v.turns = patch.turns;
    });
  }
  async finishViva(owner: string, vivaId: string, turns: VivaSession["turns"], result: unknown, evidence: NewEvidence[]) {
    await tx((db) => {
      const v = db.viva_sessions.find((x) => x.id === vivaId);
      if (!v || v.user_id !== owner) throw new StoreError("viva_not_found", "viva_not_found");
      if (v.result) return;
      evidence.forEach(checkEvidence);
      Object.assign(v, { turns, result });
      pushEvidence(db, evidence.map((r) => ({ ...r, id: uuid(), user_id: owner })));
    });
  }
  async getViva(id: string) { return read().viva_sessions.find((v) => v.id === id) ?? null; }
  async listVivas(userId: string) { return read().viva_sessions.filter((v) => v.user_id === userId); }

  // ---------------------------------------------------------------- roadmaps
  async insertRoadmap(r: Omit<RoadmapRow, "id">) {
    return tx((db) => {
      const row = { ...r, id: uuid() };
      db.roadmaps.push(row);
      return row;
    });
  }
  async listRoadmaps(userId: string) { return read().roadmaps.filter((r) => r.user_id === userId).sort((a, b) => a.generated_at.localeCompare(b.generated_at)); }
  async latestRoadmap(userId: string) { return read().roadmaps.filter((r) => r.user_id === userId).sort((a, b) => b.generated_at.localeCompare(a.generated_at))[0] ?? null; }

  // ---------------------------------------------------------------- passport sharing
  async createShare(s: Pick<PassportShare, "user_id" | "token_hash" | "label" | "expires_at">) {
    return tx((db) => {
      if (db.passport_shares.some((x) => x.token_hash === s.token_hash)) throw new StoreError("unique_violation", "token collision");
      const row: PassportShare = { ...s, id: uuid(), created_at: now(), revoked_at: null, revoke_reason: null, view_count: 0, last_viewed_at: null };
      db.passport_shares.push(row);
      return clone(row);
    });
  }
  async listShares(userId: string) { return read().passport_shares.filter((s) => s.user_id === userId).sort((a, b) => b.created_at.localeCompare(a.created_at)); }
  async getShareByHash(h: string) { return read().passport_shares.find((s) => s.token_hash === h) ?? null; }
  async revokeShare(id: string, owner: string, reason: string, at: string) {
    return tx((db) => {
      const s = db.passport_shares.find((x) => x.id === id && x.user_id === owner);
      if (!s) return null;
      if (!s.revoked_at) Object.assign(s, { revoked_at: at, revoke_reason: reason });
      return clone(s);
    });
  }
  async recordShareView(id: string, at: string) {
    await tx((db) => {
      const s = db.passport_shares.find((x) => x.id === id);
      if (s) Object.assign(s, { view_count: s.view_count + 1, last_viewed_at: at });
    });
  }
  async logPassportEvent(userId: string, event: PassportEventType, shareId: string | null) {
    await tx((db) => { db.passport_events.push({ id: ++db.seq, share_id: shareId, user_id: userId, event, at: now() }); });
  }

  // ---------------------------------------------------------------- entitlements, export, erasure
  async activeEntitlements(userId: string, at: string) {
    return read().entitlements.filter((e) => e.user_id === userId && e.status === "active" && e.valid_from <= at && (!e.valid_to || e.valid_to > at));
  }
  async exportUser(userId: string) {
    const db = read();
    return {
      profile: db.profiles.find((p) => p.id === userId) ?? null,
      submissions: db.submissions.filter((s) => s.user_id === userId),
      evidence: db.evidence.filter((e) => e.user_id === userId),
      attempts: db.attempts.filter((a) => a.user_id === userId),
      viva_sessions: db.viva_sessions.filter((v) => v.user_id === userId),
      roadmaps: db.roadmaps.filter((r) => r.user_id === userId),
      ai_evaluations: db.ai_evaluations.filter((r) => r.user_id === userId),
      evidence_events: db.evidence_events.filter((r) => r.user_id === userId),
      passport_shares: db.passport_shares.filter((s) => s.user_id === userId).map(({ token_hash: _t, ...s }) => s),
      entitlements: db.entitlements.filter((e) => e.user_id === userId),
      payments: db.payments.filter((p) => p.user_id === userId),
    };
  }
  async eraseUser(userId: string) {
    return tx((db) => {
      const counts: Record<string, number> = {};
      const drop = <K extends keyof DB>(k: K, pred: (x: never) => boolean) => {
        const arr = db[k] as unknown as never[];
        const keep = arr.filter((x) => !pred(x));
        counts[k as string] = arr.length - keep.length;
        (db[k] as unknown) = keep;
      };
      drop("passport_events", (x: { user_id: string }) => x.user_id === userId);
      drop("passport_shares", (x: { user_id: string }) => x.user_id === userId);
      drop("entitlements", (x: { user_id: string }) => x.user_id === userId);
      drop("evidence", (x: { user_id: string }) => x.user_id === userId);
      drop("viva_sessions", (x: { user_id: string }) => x.user_id === userId);
      drop("roadmaps", (x: { user_id: string }) => x.user_id === userId);
      drop("assessment_results", (x: { user_id: string }) => x.user_id === userId);
      drop("ai_evaluations", (x: { user_id: string }) => x.user_id === userId);
      drop("evidence_events", (x: { user_id: string }) => x.user_id === userId);
      drop("attempts", (x: { user_id: string }) => x.user_id === userId);
      drop("submissions", (x: { user_id: string }) => x.user_id === userId);
      drop("llm_calls", (x: { session_id: string | null }) => x.session_id === userId);
      counts.payments_unlinked = 0;
      for (const p of db.payments) if (p.user_id === userId) { p.user_id = null; counts.payments_unlinked++; }
      drop("profiles", (x: { id: string }) => x.id === userId);
      db.erasure_log.push({ subject_hash: crypto.createHash("sha256").update(userId).digest("hex"), requested_at: now(), counts });
      return counts;
    });
  }

  // ---------------------------------------------------------------- billing (OpsStore)
  async recordPaymentEvent(e: Omit<PaymentEvent, "id" | "status" | "error" | "received_at" | "processed_at">) {
    return tx((db) => {
      const prev = db.payment_events.find((x) => x.provider === e.provider && x.event_id === e.event_id);
      if (prev) return { event: clone(prev), duplicate: true };
      const row: PaymentEvent = { ...e, id: ++db.seq, status: "received", error: null, received_at: now(), processed_at: null };
      db.payment_events.push(row);
      return { event: clone(row), duplicate: false };
    });
  }
  async finishPaymentEvent(id: number, status: PaymentEvent["status"], error: string | null, at: string) {
    await tx((db) => {
      const e = db.payment_events.find((x) => x.id === id);
      if (e) Object.assign(e, { status, error, processed_at: at });
    });
  }
  async getPayment(provider: "razorpay", pid: string) { return read().payments.find((p) => p.provider === provider && p.provider_payment_id === pid) ?? null; }
  async upsertPayment(p: Omit<Payment, "id">) {
    return tx((db) => {
      const prev = db.payments.find((x) => x.provider === p.provider && x.provider_payment_id === p.provider_payment_id);
      if (!prev) {
        const row = { ...p, id: uuid() };
        db.payments.push(row);
        return clone(row);
      }
      if (prev.status === "captured" && p.status === "refunded") Object.assign(prev, { status: "refunded", refunded_at: p.refunded_at });
      return clone(prev);
    });
  }
  async grantEntitlement(e: Pick<Entitlement, "user_id" | "feature" | "source" | "source_ref" | "valid_from" | "valid_to">) {
    return tx((db) => {
      if (!db.profiles.some((p) => p.id === e.user_id)) throw new StoreError("foreign_key_violation", "entitlement for unknown user");
      const prev = db.entitlements.find((x) => x.user_id === e.user_id && x.feature === e.feature && x.source_ref === e.source_ref);
      if (prev) return clone(prev);
      const row: Entitlement = { ...e, id: uuid(), status: "active", revoked_at: null, revoke_reason: null, created_at: now() };
      db.entitlements.push(row);
      return clone(row);
    });
  }
  async revokeEntitlementsBySource(sourceRef: string, reason: string, at: string) {
    return tx((db) => {
      let n = 0;
      for (const e of db.entitlements) if (e.source_ref === sourceRef && e.status === "active") { Object.assign(e, { status: "revoked", revoked_at: at, revoke_reason: reason }); n++; }
      return n;
    });
  }

  // ---------------------------------------------------------------- jobs (OpsStore)
  async enqueueJob(kind: string, payload: Record<string, unknown>, opts: { idempotencyKey?: string; maxAttempts?: number; runAfter?: string } = {}) {
    return tx((db) => {
      if (opts.idempotencyKey) {
        const prev = db.jobs.find((j) => j.idempotency_key === opts.idempotencyKey);
        if (prev) return clone(prev);
      }
      const at = now();
      const row: Job = { id: ++db.seq, kind, payload, idempotency_key: opts.idempotencyKey ?? null, status: "queued", attempts: 0, max_attempts: opts.maxAttempts ?? 5, run_after: opts.runAfter ?? at, locked_until: null, locked_by: null, last_error: null, created_at: at, updated_at: at, finished_at: null };
      db.jobs.push(row);
      return clone(row);
    });
  }
  async claimJobs(kinds: string[], limit: number, leaseSeconds: number, worker: string) {
    return tx((db) => {
      const at = now();
      const due = db.jobs.filter((j) => kinds.includes(j.kind) && (((j.status === "queued" || j.status === "failed") && j.run_after <= at) || (j.status === "running" && (j.locked_until ?? "") < at)))
        .sort((a, b) => a.run_after.localeCompare(b.run_after) || a.id - b.id).slice(0, limit);
      for (const j of due) Object.assign(j, { status: "running", attempts: j.attempts + 1, locked_until: new Date(Date.now() + leaseSeconds * 1000).toISOString(), locked_by: worker, updated_at: at });
      return clone(due);
    });
  }
  async completeJob(id: number, worker: string) {
    return tx((db) => {
      const j = db.jobs.find((x) => x.id === id && x.status === "running" && x.locked_by === worker);
      if (!j) return false;
      Object.assign(j, { status: "succeeded", finished_at: now(), updated_at: now(), locked_until: null, last_error: null });
      return true;
    });
  }
  async failJob(id: number, worker: string, error: string) {
    return tx((db) => {
      const j = db.jobs.find((x) => x.id === id && x.status === "running" && x.locked_by === worker);
      if (!j) return "not_owner" as const;
      const at = now();
      if (j.attempts >= j.max_attempts) {
        Object.assign(j, { status: "dead", last_error: error.slice(0, 2000), finished_at: at, updated_at: at, locked_until: null });
        return "dead" as const;
      }
      Object.assign(j, { status: "failed", last_error: error.slice(0, 2000), locked_until: null, updated_at: at, run_after: new Date(Date.now() + Math.min(3600, 30 * 2 ** j.attempts) * 1000).toISOString() });
      return "failed" as const;
    });
  }
  async listJobs(f: { status?: Job["status"]; kind?: string }) {
    return read().jobs.filter((j) => (!f.status || j.status === f.status) && (!f.kind || j.kind === f.kind));
  }
}

/** LLM cache + call log in the same local file. */
export class LocalLlmStore implements LlmStore {
  async getCache(key: string) { return read().llm_cache[key]?.response ?? null; }
  async setCache(key: string, response: unknown, model: string) { await tx((db) => { db.llm_cache[key] = { response, model, created_at: now() }; }); }
  async logCall(e: CallLogEntry) { await tx((db) => { db.llm_calls.push(e); }); }
  async countCalls(sessionId: string, since: string) { return read().llm_calls.filter((c) => c.session_id === sessionId && !c.cache_hit && c.at >= since).length; }
}
