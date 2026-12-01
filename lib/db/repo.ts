/**
 * Data access contracts. Two backends:
 *  - Supabase (when NEXT_PUBLIC_SUPABASE_URL is set): reads through the caller's RLS client,
 *    writes through the service role bound to the verified session user (migration 0003 removed
 *    every client write policy).
 *  - Local file store (.data/db.json): zero-config dev/test mode. Refuses to run in production.
 * Engine code never touches the DB; route handlers and services go through these interfaces.
 *
 * Repo      data owned by one user (scoped with ownerScoped() for request handling)
 * OpsStore  server-only records: payment events, payments, entitlement writes, jobs
 */
import type { EvidenceRow } from "@/lib/engine/types";
import type {
  AiEvaluation, AssessmentResultRecord, Attempt, EvidenceEvent, NewAiEvaluation, Entitlement, Job, NewAttempt, NewEvidence, NewSubmission, PassportEventType, PassportShare, Payment, PaymentEvent, Profile, RoadmapRow, Submission, VivaSession,
} from "./types";

export interface Repo {
  getProfile(userId: string): Promise<Profile | null>;
  getProfileByHandle(handle: string): Promise<Profile | null>;
  upsertProfile(p: Profile): Promise<Profile>;

  /** Submissions without evidence (taste tasks, project briefs). Graded work uses recordSubmission. */
  insertSubmission(s: NewSubmission & { id?: string; created_at?: string }): Promise<Submission>;
  updateSubmission(id: string, patch: Partial<Pick<Submission, "meta">>): Promise<void>;
  getSubmission(id: string): Promise<Submission | null>;
  listSubmissions(userId: string): Promise<Submission[]>;

  /** Append-only. */
  appendEvidence(userId: string, rows: NewEvidence[]): Promise<EvidenceRow[]>;
  listEvidence(userId: string): Promise<EvidenceRow[]>;

  /**
   * Atomic: insert the submission, its evidence and (when attemptId is given) move the attempt
   * from grading/grading_failed to graded. Idempotent per attempt: a replay returns the existing id.
   */
  recordSubmission(owner: string, attemptId: string | null, sub: NewSubmission, evidence: NewEvidence[]): Promise<string>;

  createAttempt(a: NewAttempt): Promise<Attempt>;
  getAttempt(id: string): Promise<Attempt | null>;
  /** An unexpired, ungraded attempt for the same task (reused so reloading the page does not mint new attempts). */
  findOpenAttempt(userId: string, taskId: string, projectId: string | null, now: string): Promise<Attempt | null>;
  /** issued -> grading, storing the answer durably first. null when the precondition no longer holds. */
  beginGrading(id: string, owner: string, answer: string, answerSha: string, graderVersion: string, now: string): Promise<Attempt | null>;
  /** grading_failed (or grading with a stale lease) -> grading, for a retry. null when not retryable. */
  resumeGrading(id: string, staleBefore: string, now: string): Promise<Attempt | null>;
  /** grading|executing|queued -> grading_failed (infrastructure failure; never a student failure). */
  markGradingFailed(id: string, error: string, now: string): Promise<void>;
  /** Asynchronous (code) attempts: issued -> queued, storing the answer first. null when not issued/expired. */
  queueAttempt(id: string, owner: string, answer: string, answerSha: string, now: string): Promise<Attempt | null>;
  /** grading_failed -> queued (retry after an infrastructure failure; the stored answer is reused). */
  requeueAttempt(id: string, owner: string, now: string): Promise<Attempt | null>;
  /** queued -> executing (worker). null when another worker already took it. */
  startExecution(id: string, now: string): Promise<Attempt | null>;
  /** Persist provider tickets while executing, so a restart polls instead of re-executing. */
  saveExecutionState(id: string, state: Record<string, unknown>, now: string): Promise<void>;
  /** v2: submission + evidence (with provenance) + server-only raw result + attempt -> graded, atomically. */
  recordGraded(owner: string, attemptId: string | null, sub: NewSubmission, evidence: NewEvidence[], result: AssessmentResultRecord | null): Promise<string>;

  /** Evidence lifecycle events (append-only). Students read their own; only reviewers/operators append. */
  listEvidenceEvents(userId: string): Promise<EvidenceEvent[]>;
  appendEvidenceEvent(e: Omit<EvidenceEvent, "id" | "created_at">): Promise<EvidenceEvent>;

  /** AI qualitative evaluations (append-only; never touch grading or evidence). */
  insertAiEvaluation(e: NewAiEvaluation): Promise<AiEvaluation>;
  listAiEvaluations(userId: string, targetId?: string): Promise<AiEvaluation[]>;

  createViva(v: Omit<VivaSession, "id" | "created_at">): Promise<VivaSession>;
  updateViva(id: string, patch: Partial<Pick<VivaSession, "turns">>): Promise<void>;
  /** Atomic: final turns + result + L3 evidence. A second call is a no-op. */
  finishViva(owner: string, vivaId: string, turns: VivaSession["turns"], result: unknown, evidence: NewEvidence[]): Promise<void>;
  getViva(id: string): Promise<VivaSession | null>;
  listVivas(userId: string): Promise<VivaSession[]>;

  insertRoadmap(r: Omit<RoadmapRow, "id">): Promise<RoadmapRow>;
  latestRoadmap(userId: string): Promise<RoadmapRow | null>;
  /** All roadmap versions, oldest first. */
  listRoadmaps(userId: string): Promise<RoadmapRow[]>;

  createShare(s: Pick<PassportShare, "user_id" | "token_hash" | "label" | "expires_at">): Promise<PassportShare>;
  listShares(userId: string): Promise<PassportShare[]>;
  getShareByHash(tokenHash: string): Promise<PassportShare | null>;
  revokeShare(id: string, owner: string, reason: string, now: string): Promise<PassportShare | null>;
  recordShareView(id: string, now: string): Promise<void>;
  logPassportEvent(userId: string, event: PassportEventType, shareId: string | null): Promise<void>;

  activeEntitlements(userId: string, now: string): Promise<Entitlement[]>;

  /** Everything held about a user (DPDP access request). */
  exportUser(userId: string): Promise<Record<string, unknown>>;
  /** Erase a user's data; payments are kept for accounting with the user link removed. */
  eraseUser(userId: string): Promise<Record<string, number>>;
}

export interface OpsStore {
  /** Insert unless (provider, event_id) exists. duplicate = true on a replayed delivery. */
  recordPaymentEvent(e: Omit<PaymentEvent, "id" | "status" | "error" | "received_at" | "processed_at">): Promise<{ event: PaymentEvent; duplicate: boolean }>;
  finishPaymentEvent(id: number, status: PaymentEvent["status"], error: string | null, now: string): Promise<void>;
  getPayment(provider: "razorpay", providerPaymentId: string): Promise<Payment | null>;
  /** Insert, or move an existing payment captured -> refunded. Never refunded -> captured. */
  upsertPayment(p: Omit<Payment, "id">): Promise<Payment>;
  /** Idempotent per (user, feature, source_ref). */
  grantEntitlement(e: Pick<Entitlement, "user_id" | "feature" | "source" | "source_ref" | "valid_from" | "valid_to">): Promise<Entitlement>;
  revokeEntitlementsBySource(sourceRef: string, reason: string, now: string): Promise<number>;

  /** Idempotent per idempotency_key: returns the existing job when the key is taken. */
  enqueueJob(kind: string, payload: Record<string, unknown>, opts?: { idempotencyKey?: string; maxAttempts?: number; runAfter?: string }): Promise<Job>;
  claimJobs(kinds: string[], limit: number, leaseSeconds: number, worker: string): Promise<Job[]>;
  completeJob(id: number, worker: string): Promise<boolean>;
  failJob(id: number, worker: string, error: string): Promise<"failed" | "dead" | "not_owner">;
  listJobs(filter: { status?: Job["status"]; kind?: string }): Promise<Job[]>;
  /** Attempts stuck in grading past `staleBefore`, or in grading_failed (for the retry sweep). */
  listRetryableAttempts(staleBefore: string, limit: number): Promise<Attempt[]>;
}

export const supabaseConfigured = () => !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
