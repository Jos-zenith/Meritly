/**
 * Supabase implementation.
 *
 *   read   the caller's RLS-scoped client (anon key + user JWT): a user can only read own rows
 *   write  the service-role client (migration 0003 removed every client write policy).
 *          Every write is bound to `owner`, the user id taken from the VERIFIED server session,
 *          never from the request body: insert payloads must carry that id, updates filter on it.
 *   owner  "service" only for explicitly elevated server paths (seed script, public passport after
 *          the consent/token check, the retry worker, webhooks); see docs/backend/SECURITY.md.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EvidenceRow } from "@/lib/engine/types";
import type { CallLogEntry, LlmStore } from "@/lib/llm/store";
import type { OpsStore, Repo } from "./repo";
import type { AssessmentResultRecord, Attempt, Entitlement, Job, NewAttempt, NewEvidence, NewSubmission, PassportEventType, PassportShare, Payment, PaymentEvent, Profile, RoadmapRow, Submission, VivaSession, AiEvaluation, NewAiEvaluation, EvidenceEvent } from "./types";

export class DbError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

function must<T>(r: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (r.error) {
    const m = r.error.message;
    const code = /attempt_not_found|viva_not_found/.test(m) ? m.match(/attempt_not_found|viva_not_found/)![0] : /attempt_state/.test(m) ? "attempt_state" : r.error.code === "23505" ? "unique_violation" : r.error.code === "23503" ? "foreign_key_violation" : r.error.code === "23514" ? "check_violation" : "db_error";
    throw new DbError(code, `supabase: ${m}`);
  }
  return r.data as T;
}

export type Owner = string | "service";

export class SupabaseRepo implements Repo {
  constructor(private read: SupabaseClient, private write: SupabaseClient | null, private owner: Owner | null) {}

  private w(): SupabaseClient {
    if (!this.write || !this.owner) throw new DbError("read_only", "This session cannot write.");
    return this.write;
  }
  /** The owner a write must belong to; throws on any attempt to write another user's data. */
  private bind(userId: string) {
    this.w();
    if (this.owner !== "service" && userId !== this.owner) throw new DbError("forbidden", "write for another user refused");
    return userId;
  }
  private scope<Q extends { eq: (c: string, v: string) => Q }>(q: Q, col = "user_id"): Q {
    return this.owner === "service" ? q : q.eq(col, this.owner!);
  }

  async getProfile(id: string) { return must(await this.read.from("profiles").select("*").eq("id", id).maybeSingle()) as Profile | null; }
  async getProfileByHandle(h: string) { return must(await this.read.from("profiles").select("*").eq("handle", h).maybeSingle()) as Profile | null; }
  async upsertProfile(p: Profile) { this.bind(p.id); return must(await this.w().from("profiles").upsert(p).select().single()) as Profile; }

  async insertSubmission(s: NewSubmission & { id?: string; created_at?: string }) {
    this.bind(s.user_id);
    return must(await this.w().from("submissions").insert(s).select().single()) as Submission;
  }
  async updateSubmission(id: string, patch: Partial<Pick<Submission, "meta">>) {
    must(await this.scope(this.w().from("submissions").update({ meta: patch.meta }).eq("id", id)));
  }
  async getSubmission(id: string) { return must(await this.read.from("submissions").select("*").eq("id", id).maybeSingle()) as Submission | null; }
  async listSubmissions(userId: string) { return must(await this.read.from("submissions").select("*").eq("user_id", userId).order("created_at", { ascending: false })) as Submission[]; }

  async appendEvidence(userId: string, rows: NewEvidence[]) {
    this.bind(userId);
    if (!rows.length) return [];
    return must(await this.w().from("evidence").insert(rows.map((r) => ({ ...r, user_id: userId }))).select()) as EvidenceRow[];
  }
  async listEvidence(userId: string) { return must(await this.read.from("evidence").select("*").eq("user_id", userId)) as EvidenceRow[]; }

  async recordSubmission(owner: string, attemptId: string | null, sub: NewSubmission, evidence: NewEvidence[]) {
    this.bind(owner);
    return must(await this.w().rpc("record_submission", { p_owner: owner, p_attempt: attemptId, p_submission: sub, p_evidence: evidence })) as string;
  }

  async createAttempt(a: NewAttempt) { this.bind(a.user_id); return must(await this.w().from("assessment_attempts").insert(a).select().single()) as Attempt; }
  async getAttempt(id: string) { return must(await this.read.from("assessment_attempts").select("*").eq("id", id).maybeSingle()) as Attempt | null; }
  async findOpenAttempt(userId: string, taskId: string, projectId: string | null, now: string) {
    let q = this.read.from("assessment_attempts").select("*").eq("user_id", userId).eq("task_id", taskId).eq("status", "issued").gt("expires_at", now);
    q = projectId ? q.eq("project_id", projectId) : q.is("project_id", null);
    return must(await q.order("issued_at", { ascending: false }).limit(1).maybeSingle()) as Attempt | null;
  }
  async beginGrading(id: string, owner: string, answer: string, answerSha: string, graderVersion: string, now: string) {
    this.bind(owner);
    // Conditional update = optimistic concurrency: only one request can move issued -> grading.
    return must(await this.w().from("assessment_attempts")
      .update({ status: "grading", answer, answer_sha256: answerSha, grader_version: graderVersion, submitted_at: now, updated_at: now, grading_runs: 1 })
      .eq("id", id).eq("user_id", owner).eq("status", "issued").gt("expires_at", now).select().maybeSingle()) as Attempt | null;
  }
  async resumeGrading(id: string, staleBefore: string, now: string) {
    const cur = must(await this.w().from("assessment_attempts").select("*").eq("id", id).maybeSingle()) as Attempt | null;
    if (!cur || !(cur.status === "grading_failed" || (cur.status === "grading" && cur.updated_at < staleBefore))) return null;
    return must(await this.w().from("assessment_attempts").update({ status: "grading", updated_at: now, grading_runs: cur.grading_runs + 1 })
      .eq("id", id).eq("status", cur.status).eq("updated_at", cur.updated_at).select().maybeSingle()) as Attempt | null;
  }
  async markGradingFailed(id: string, error: string, now: string) {
    must(await this.w().from("assessment_attempts").update({ status: "grading_failed", last_error: error.slice(0, 2000), updated_at: now }).eq("id", id).in("status", ["grading", "executing", "queued"]));
  }
  async queueAttempt(id: string, owner: string, answer: string, answerSha: string, now: string) {
    this.bind(owner);
    return must(await this.w().from("assessment_attempts").update({ status: "queued", answer, answer_sha256: answerSha, submitted_at: now, updated_at: now })
      .eq("id", id).eq("user_id", owner).eq("status", "issued").gt("expires_at", now).select().maybeSingle()) as Attempt | null;
  }
  async requeueAttempt(id: string, owner: string, now: string) {
    this.bind(owner);
    return must(await this.w().from("assessment_attempts").update({ status: "queued", execution_state: null, updated_at: now }).eq("id", id).eq("user_id", owner).eq("status", "grading_failed").select().maybeSingle()) as Attempt | null;
  }
  async startExecution(id: string, now: string) {
    const cur = must(await this.w().from("assessment_attempts").select("grading_runs").eq("id", id).eq("status", "queued").maybeSingle()) as { grading_runs: number } | null;
    if (!cur) return null;
    return must(await this.w().from("assessment_attempts").update({ status: "executing", grading_runs: cur.grading_runs + 1, updated_at: now }).eq("id", id).eq("status", "queued").select().maybeSingle()) as Attempt | null;
  }
  async saveExecutionState(id: string, state: Record<string, unknown>, now: string) {
    must(await this.w().from("assessment_attempts").update({ execution_state: state, updated_at: now }).eq("id", id).eq("status", "executing"));
  }
  async recordGraded(owner: string, attemptId: string | null, sub: NewSubmission, evidence: NewEvidence[], result: AssessmentResultRecord | null) {
    this.bind(owner);
    return must(await this.w().rpc("record_submission_v2", { p_owner: owner, p_attempt: attemptId, p_submission: sub, p_evidence: evidence, p_result: result })) as string;
  }

  async createViva(v: Omit<VivaSession, "id" | "created_at">) {
    this.bind(v.user_id);
    const r = await this.w().from("viva_sessions").insert(v).select().single();
    if (r.error?.code === "23505") return must(await this.w().from("viva_sessions").select("*").eq("submission_id", v.submission_id).is("result", null).single()) as VivaSession;
    return must(r) as VivaSession;
  }
  async updateViva(id: string, patch: Partial<Pick<VivaSession, "turns">>) {
    must(await this.scope(this.w().from("viva_sessions").update({ turns: patch.turns }).eq("id", id).is("result", null)));
  }
  async finishViva(owner: string, vivaId: string, turns: VivaSession["turns"], result: unknown, evidence: NewEvidence[]) {
    this.bind(owner);
    must(await this.w().rpc("finish_viva", { p_owner: owner, p_viva: vivaId, p_turns: turns, p_result: result, p_evidence: evidence }));
  }
  async listEvidenceEvents(userId: string) { return must(await this.read.from("evidence_events").select("*").eq("user_id", userId).order("created_at", { ascending: true })) as EvidenceEvent[]; }
  async appendEvidenceEvent(e: Omit<EvidenceEvent, "id" | "created_at">) { return must(await this.w().from("evidence_events").insert(e).select().single()) as EvidenceEvent; }
  async insertAiEvaluation(e: NewAiEvaluation) { this.bind(e.user_id); return must(await this.w().from("ai_evaluations").insert(e).select().single()) as AiEvaluation; }
  async listAiEvaluations(userId: string, targetId?: string) {
    let q = this.read.from("ai_evaluations").select("*").eq("user_id", userId);
    if (targetId) q = q.eq("target_id", targetId);
    return must(await q.order("created_at", { ascending: false })) as AiEvaluation[];
  }
  async getViva(id: string) { return must(await this.read.from("viva_sessions").select("*").eq("id", id).maybeSingle()) as VivaSession | null; }
  async listVivas(userId: string) { return must(await this.read.from("viva_sessions").select("*").eq("user_id", userId)) as VivaSession[]; }

  async insertRoadmap(r: Omit<RoadmapRow, "id">) { this.bind(r.user_id); return must(await this.w().from("roadmaps").insert(r).select().single()) as RoadmapRow; }
  async listRoadmaps(userId: string) { return must(await this.read.from("roadmaps").select("*").eq("user_id", userId).order("generated_at", { ascending: true })) as RoadmapRow[]; }
  async latestRoadmap(userId: string) {
    return must(await this.read.from("roadmaps").select("*").eq("user_id", userId).order("generated_at", { ascending: false }).limit(1).maybeSingle()) as RoadmapRow | null;
  }

  async createShare(s: Pick<PassportShare, "user_id" | "token_hash" | "label" | "expires_at">) { this.bind(s.user_id); return must(await this.w().from("passport_shares").insert(s).select().single()) as PassportShare; }
  async listShares(userId: string) { return must(await this.read.from("passport_shares").select("*").eq("user_id", userId).order("created_at", { ascending: false })) as PassportShare[]; }
  /** Public token lookup: needs elevated read (the viewer is not the owner). */
  async getShareByHash(h: string) { return must(await this.w().from("passport_shares").select("*").eq("token_hash", h).maybeSingle()) as PassportShare | null; }
  async revokeShare(id: string, owner: string, reason: string, now: string) {
    this.bind(owner);
    const r = must(await this.w().from("passport_shares").update({ revoked_at: now, revoke_reason: reason }).eq("id", id).eq("user_id", owner).is("revoked_at", null).select().maybeSingle()) as PassportShare | null;
    return r ?? (must(await this.w().from("passport_shares").select("*").eq("id", id).eq("user_id", owner).maybeSingle()) as PassportShare | null);
  }
  async recordShareView(id: string, now: string) {
    const s = must(await this.w().from("passport_shares").select("view_count").eq("id", id).single()) as { view_count: number };
    must(await this.w().from("passport_shares").update({ view_count: s.view_count + 1, last_viewed_at: now }).eq("id", id));
  }
  async logPassportEvent(userId: string, event: PassportEventType, shareId: string | null) {
    must(await this.w().from("passport_events").insert({ user_id: userId, event, share_id: shareId }));
  }

  async activeEntitlements(userId: string, now: string) {
    return must(await this.read.from("entitlements").select("*").eq("user_id", userId).eq("status", "active").lte("valid_from", now).or(`valid_to.is.null,valid_to.gt.${now}`)) as Entitlement[];
  }

  async exportUser(userId: string) {
    this.bind(userId);
    const t = async (table: string, col = "user_id", cols = "*") => must(await this.read.from(table).select(cols).eq(col, userId));
    return {
      profile: await this.getProfile(userId),
      submissions: await t("submissions"), evidence: await t("evidence"), attempts: await t("assessment_attempts"),
      viva_sessions: await t("viva_sessions"), roadmaps: await t("roadmaps"), ai_evaluations: await t("ai_evaluations"), evidence_events: await t("evidence_events"),
      passport_shares: await t("passport_shares", "user_id", "id,label,created_at,expires_at,revoked_at,revoke_reason,view_count,last_viewed_at"),
      entitlements: await t("entitlements"), payments: await t("payments"),
    };
  }
  async eraseUser(userId: string) { this.bind(userId); return must(await this.w().rpc("erase_user", { p_user: userId })) as Record<string, number>; }
}

/** Server-only records. Always the service-role client. */
export class SupabaseOps implements OpsStore {
  constructor(private db: SupabaseClient) {}

  async recordPaymentEvent(e: Omit<PaymentEvent, "id" | "status" | "error" | "received_at" | "processed_at">) {
    const r = await this.db.from("payment_events").insert(e).select().single();
    if (r.error?.code === "23505") return { event: must(await this.db.from("payment_events").select("*").eq("provider", e.provider).eq("event_id", e.event_id).single()) as PaymentEvent, duplicate: true };
    return { event: must(r) as PaymentEvent, duplicate: false };
  }
  async finishPaymentEvent(id: number, status: PaymentEvent["status"], error: string | null, now: string) {
    must(await this.db.from("payment_events").update({ status, error, processed_at: now }).eq("id", id));
  }
  async getPayment(provider: "razorpay", pid: string) { return must(await this.db.from("payments").select("*").eq("provider", provider).eq("provider_payment_id", pid).maybeSingle()) as Payment | null; }
  async upsertPayment(p: Omit<Payment, "id">) {
    const prev = await this.getPayment(p.provider, p.provider_payment_id);
    if (!prev) return must(await this.db.from("payments").insert(p).select().single()) as Payment;
    if (prev.status === "captured" && p.status === "refunded") return must(await this.db.from("payments").update({ status: "refunded", refunded_at: p.refunded_at }).eq("id", prev.id).eq("status", "captured").select().single()) as Payment;
    return prev;
  }
  async grantEntitlement(e: Pick<Entitlement, "user_id" | "feature" | "source" | "source_ref" | "valid_from" | "valid_to">) {
    const r = await this.db.from("entitlements").insert({ ...e, status: "active" }).select().single();
    if (r.error?.code === "23505") return must(await this.db.from("entitlements").select("*").eq("user_id", e.user_id).eq("feature", e.feature).eq("source_ref", e.source_ref).single()) as Entitlement;
    return must(r) as Entitlement;
  }
  async revokeEntitlementsBySource(sourceRef: string, reason: string, now: string) {
    const r = must(await this.db.from("entitlements").update({ status: "revoked", revoked_at: now, revoke_reason: reason }).eq("source_ref", sourceRef).eq("status", "active").select("id")) as { id: string }[];
    return r.length;
  }

  async enqueueJob(kind: string, payload: Record<string, unknown>, opts: { idempotencyKey?: string; maxAttempts?: number; runAfter?: string } = {}) {
    const row = { kind, payload, idempotency_key: opts.idempotencyKey ?? null, max_attempts: opts.maxAttempts ?? 5, ...(opts.runAfter ? { run_after: opts.runAfter } : {}) };
    const r = await this.db.from("jobs").insert(row).select().single();
    if (r.error?.code === "23505" && opts.idempotencyKey) return must(await this.db.from("jobs").select("*").eq("idempotency_key", opts.idempotencyKey).single()) as Job;
    return must(r) as Job;
  }
  async claimJobs(kinds: string[], limit: number, leaseSeconds: number, worker: string) {
    return must(await this.db.rpc("claim_jobs", { p_kinds: kinds, p_limit: limit, p_lease_seconds: leaseSeconds, p_worker: worker })) as Job[];
  }
  async completeJob(id: number, worker: string) { return !!must(await this.db.rpc("complete_job", { p_id: id, p_worker: worker })); }
  async failJob(id: number, worker: string, error: string) { return must(await this.db.rpc("fail_job", { p_id: id, p_worker: worker, p_error: error })) as "failed" | "dead" | "not_owner"; }
  async listJobs(f: { status?: Job["status"]; kind?: string }) {
    let q = this.db.from("jobs").select("*");
    if (f.status) q = q.eq("status", f.status);
    if (f.kind) q = q.eq("kind", f.kind);
    return must(await q.order("id", { ascending: false }).limit(200)) as Job[];
  }
  async listRetryableAttempts(staleBefore: string, limit: number) {
    return must(await this.db.from("assessment_attempts").select("*").or(`status.eq.grading_failed,and(status.eq.grading,updated_at.lt.${staleBefore})`).limit(limit)) as Attempt[];
  }
}

/** LLM cache/log in Postgres (service role: llm_cache has no public policies). */
export class SupabaseLlmStore implements LlmStore {
  constructor(private admin: SupabaseClient) {}
  async getCache(key: string) {
    const r = await this.admin.from("llm_cache").select("response").eq("key", key).maybeSingle();
    return r.data?.response ?? null;
  }
  async setCache(key: string, response: unknown, model: string) { await this.admin.from("llm_cache").upsert({ key, response, model }); }
  async logCall(e: CallLogEntry) {
    const { session_id, ...rest } = e;
    await this.admin.from("llm_calls").insert({ ...rest, session_id: /^[0-9a-f-]{36}$/.test(session_id ?? "") ? session_id : null });
  }
  async countCalls(sessionId: string, since: string) {
    const r = await this.admin.from("llm_calls").select("id", { count: "exact", head: true }).eq("session_id", sessionId).eq("cache_hit", false).gte("at", since);
    return r.count ?? 0;
  }
}
