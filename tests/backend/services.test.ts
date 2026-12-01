/**
 * Backend service tests on the local store (same contracts as Supabase): attempts lifecycle,
 * idempotency, concurrency, infrastructure failure vs student failure, retries, ownership
 * scoping, passport sharing, billing webhooks, erasure, error normalisation, log redaction.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalRepo, StoreError } from "@/lib/db/local";
import { ownerScoped } from "@/lib/db/scoped";
import type { Profile } from "@/lib/db/types";
import { commitment, deriveHiddenSeeds, issueAttempt, retryAttempt, seedSecret, submitAttempt, RETRY_JOB } from "@/lib/services/attempts";
import { hiddenSeeds } from "@/lib/tasks/quickkart/generate";
import { REF_T1 } from "@/lib/tasks/quickkart/reference";
import { nodeRunner } from "@/lib/grader/runner-node";
import type { SqlRunner } from "@/lib/grader/types";
import { runJobs } from "@/lib/jobs/runner";
import { can, processRazorpayWebhook, verifySignature, type Plan } from "@/lib/services/billing";
import { createShare, hashToken, resolveShare, revokeShare } from "@/lib/services/passport";
import { DomainError, log, redact, setLogSink } from "@/lib/obs/log";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const profile = (id: string, handle: string, pub = false): Profile => ({ id, handle, display_name: null, education: null, year: null, interests: [], claimed_skills: [], hours_per_week: 8, target_weeks: null, target_role: "data_analyst", passport_public: pub, is_demo: false, created_at: new Date().toISOString() });

let local: LocalRepo;
beforeEach(async () => {
  process.env.LOCAL_DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "meritly-db-"));
  delete process.env.MERITLY_ENV;
  local = new LocalRepo();
  await local.upsertProfile(profile(A, "alice"));
  await local.upsertProfile(profile(B, "bob"));
});
afterEach(() => { delete process.env.MERITLY_ENV; delete process.env.SEED_SECRET; });

const asA = () => ownerScoped(local, A, false);
const asB = () => ownerScoped(local, B, false);
const brokenRunner: SqlRunner = { run: async () => { throw new Error("worker crashed"); } };

describe("assessment attempts", () => {
  it("hidden seeds come from the server secret + attempt id, not from the visible seed", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    const seeds = deriveHiddenSeeds(a.id);
    expect(seeds).not.toEqual(hiddenSeeds(a.variant_seed));
    expect(deriveHiddenSeeds(a.id, "another-secret-of-sufficient-length!!")).not.toEqual(seeds);
    expect(a.hidden_seed_commitment).toBe(commitment(a.id, seeds));
    expect(JSON.stringify(a)).not.toMatch(new RegExp(String(seeds[0])));
  });
  it("reuses the open attempt on reload instead of minting a new one", async () => {
    const a1 = await issueAttempt(asA(), A, "t1_clean", null);
    const a2 = await issueAttempt(asA(), A, "t1_clean", null);
    expect(a2.id).toBe(a1.id);
  });
  it("grades once, records submission + evidence atomically, and replays idempotently", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    const r1 = await submitAttempt(asA(), local, A, a.id, REF_T1, { runner: nodeRunner });
    const r2 = await submitAttempt(asA(), local, A, a.id, "select 1", { runner: nodeRunner });
    expect(r1.replay).toBe(false);
    expect(r2).toEqual({ submissionId: r1.submissionId, replay: true });
    expect((await local.listSubmissions(A)).length).toBe(1);
    const ev = (await local.listEvidence(A)).filter((e) => e.source_submission === r1.submissionId);
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((e) => e.outcome === "passed" && e.level === 2)).toBe(true);
    expect((await local.getAttempt(a.id))!.status).toBe("graded");
  });
  it("concurrent submits produce exactly one submission", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    const rs = await Promise.allSettled([submitAttempt(asA(), local, A, a.id, REF_T1, { runner: nodeRunner }), submitAttempt(asA(), local, A, a.id, REF_T1, { runner: nodeRunner })]);
    expect(rs.filter((r) => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    for (const r of rs) if (r.status === "rejected") expect((r.reason as DomainError).code).toBe("grading_in_progress");
    expect((await local.listSubmissions(A)).length).toBe(1);
  });
  it("an infrastructure failure is not a student failure: no submission, no evidence, answer kept, retry queued", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    await expect(submitAttempt(asA(), local, A, a.id, REF_T1, { runner: brokenRunner })).rejects.toMatchObject({ code: "grading_delayed", cls: "infrastructure" });
    const cur = (await local.getAttempt(a.id))!;
    expect(cur).toMatchObject({ status: "grading_failed", answer: REF_T1, submission_id: null });
    expect(await local.listSubmissions(A)).toEqual([]);
    expect(await local.listEvidence(A)).toEqual([]);
    const jobs = await local.listJobs({ kind: RETRY_JOB });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toEqual({ attempt_id: a.id });
  });
  it("re-submitting a failed attempt retries the STORED answer once the grader works again", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    await expect(submitAttempt(asA(), local, A, a.id, REF_T1, { runner: brokenRunner })).rejects.toThrow();
    const r = await submitAttempt(asA(), local, A, a.id, "select 'something else'", { runner: nodeRunner });
    const sub = (await local.getSubmission(r.submissionId))!;
    expect(sub.answer).toBe(REF_T1);
    expect((sub.grading as { passed: number; total: number }).passed).toBe((sub.grading as { total: number }).total);
  });
  it("the background job regrades a failed attempt and is idempotent", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    await expect(submitAttempt(asA(), local, A, a.id, REF_T1, { runner: brokenRunner })).rejects.toThrow();
    const handlers = { [RETRY_JOB]: async (j: { payload: Record<string, unknown> }) => { await retryAttempt(local, String(j.payload.attempt_id), { runner: nodeRunner }); } };
    const rep = await runJobs(local, handlers as never, { budgetMs: 20_000 });
    expect(rep).toMatchObject({ claimed: 1, succeeded: 1, failed: 0 });
    expect((await local.getAttempt(a.id))!.status).toBe("graded");
    expect(await retryAttempt(local, a.id, { runner: nodeRunner })).toBe("skipped");
    expect((await local.listSubmissions(A)).length).toBe(1);
  });
  it("a job that keeps failing is retried with backoff and dead-lettered", async () => {
    const job = await local.enqueueJob("always.fails", {}, { maxAttempts: 2 });
    const h = { "always.fails": async () => { throw new Error("nope"); } };
    expect((await runJobs(local, h, { worker: "w1" })).failed).toBe(1);
    // make the retry due now
    const db = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_DB_DIR!, "db.json"), "utf8"));
    db.jobs[0].run_after = new Date(0).toISOString();
    fs.writeFileSync(path.join(process.env.LOCAL_DB_DIR!, "db.json"), JSON.stringify(db));
    expect((await runJobs(local, h, { worker: "w2" })).dead).toBe(1);
    expect((await local.listJobs({ status: "dead" }))[0].id).toBe(job.id);
  });
  it("a student's bad SQL is a graded failure (not an infrastructure failure) and grants nothing", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    const r = await submitAttempt(asA(), local, A, a.id, "DROP TABLE orders", { runner: nodeRunner });
    expect((await local.getSubmission(r.submissionId))!.grading).toMatchObject({ guard_error: expect.stringContaining("SELECT") });
    expect(await local.listEvidence(A)).toEqual([]);
  });
  it("refuses another user's attempt and expired attempts", async () => {
    const a = await issueAttempt(asA(), A, "t1_clean", null);
    await expect(submitAttempt(asB(), local, B, a.id, REF_T1, { runner: nodeRunner })).rejects.toMatchObject({ code: "attempt_not_found" });
    const later = () => new Date(Date.now() + 25 * 3_600_000);
    await expect(submitAttempt(asA(), local, A, a.id, REF_T1, { runner: nodeRunner, now: later })).rejects.toMatchObject({ code: "attempt_expired" });
  });
  it("production refuses a missing SEED_SECRET and the local file store", () => {
    process.env.MERITLY_ENV = "production";
    expect(() => seedSecret()).toThrow(DomainError);
    expect(() => new LocalRepo()).toThrow(StoreError);
    process.env.SEED_SECRET = "x".repeat(40);
    expect(seedSecret()).toBe("x".repeat(40));
  });
});

describe("ownership scoping (IDOR)", () => {
  it("another user's records are invisible and cannot be written", async () => {
    const sub = await local.insertSubmission({ user_id: A, task_id: "t", kind: "sql", variant_seed: 1, answer: "a", grading: {}, meta: {} });
    expect(await asB().getSubmission(sub.id)).toBeNull();
    expect(await asB().listSubmissions(A)).toEqual([]);
    await expect(asB().appendEvidence(A, [])).rejects.toMatchObject({ code: "not_owner" });
    await expect(asB().updateSubmission(sub.id, { meta: { x: 1 } })).rejects.toMatchObject({ code: "submission_not_found" });
    await expect(asB().recordSubmission(A, null, { user_id: A, task_id: "t", kind: "sql", variant_seed: 1, answer: "", grading: {}, meta: {} }, [])).rejects.toMatchObject({ code: "not_owner" });
  });
  it("read-only sessions (demo, signed out) cannot write anything", async () => {
    const ro = ownerScoped(local, A, true);
    await expect(ro.upsertProfile(profile(A, "alice"))).rejects.toMatchObject({ code: "read_only" });
    await expect(ownerScoped(local, null, false).createAttempt({ id: crypto.randomUUID(), user_id: A, task_id: "t1_clean", kind: "sql", project_id: null, variant_seed: 1, hidden_seed_commitment: "c", expires_at: "2100-01-01T00:00:00Z", assessment_id: "da.quickkart.clean", assessment_version: "1.0.0", suite_version: "s", dataset_version: "d", grading_version: "g", executor: "sqljs" })).rejects.toMatchObject({ code: "read_only" });
  });
  it("evidence rows are validated and append-only in the store", async () => {
    await expect(local.appendEvidence(A, [{ competency: "sql", level: 7 as never, outcome: "passed", ai_verified: false, source_submission: null, source_kind: "sql", reason: "", confidence: "high", assessed_at: "" }])).rejects.toMatchObject({ code: "check_violation" });
    expect("updateEvidence" in local || "deleteEvidence" in local).toBe(false);
  });
  it("atomic recordSubmission writes nothing when an evidence row is invalid", async () => {
    await expect(local.recordSubmission(A, null, { user_id: A, task_id: "t", kind: "sql", variant_seed: 1, answer: "", grading: {}, meta: {} }, [{ competency: "x", level: 9 as never, outcome: "passed", ai_verified: false, source_submission: null, source_kind: "sql", reason: "", confidence: "high", assessed_at: "" }])).rejects.toThrow();
    expect(await local.listSubmissions(A)).toEqual([]);
  });
});

describe("passport sharing", () => {
  it("needs consent, stores only the token hash, and resolves to results", async () => {
    await expect(createShare(asA(), profile(A, "alice", false), {})).rejects.toMatchObject({ code: "passport_private" });
    await local.upsertProfile(profile(A, "alice", true));
    const { token, share } = await createShare(asA(), profile(A, "alice", true), { expiresInDays: 30 });
    expect(JSON.stringify(share)).not.toContain(hashToken(token));
    expect(JSON.stringify(await local.listShares(A))).not.toContain(token);
    const r = await resolveShare(local, token);
    expect(r.status).toBe("ok");
    expect((await local.listShares(A))[0].view_count).toBe(1);
  });
  it("revocation, expiry, consent withdrawal and bad tokens are all denied", async () => {
    await local.upsertProfile(profile(A, "alice", true));
    const one = await createShare(asA(), profile(A, "alice", true), {});
    const two = await createShare(asA(), profile(A, "alice", true), { expiresInDays: 1 });
    await expect(revokeShare(asB(), B, one.share.id, "x")).rejects.toMatchObject({ code: "share_not_found" });
    await revokeShare(asA(), A, one.share.id, "done");
    expect((await resolveShare(local, one.token)).status).toBe("revoked");
    expect((await resolveShare(local, two.token, new Date(Date.now() + 2 * 86_400_000))).status).toBe("expired");
    await local.upsertProfile(profile(A, "alice", false));
    expect((await resolveShare(local, two.token)).status).toBe("private");
    expect((await resolveShare(local, "short")).status).toBe("not_found");
    expect((await resolveShare(local, "A".repeat(32))).status).toBe("not_found");
  });
});

describe("billing webhooks", () => {
  const SECRET = "whsec_test_secret_value";
  const PLANS: Record<string, Plan> = { pro_month: { features: ["pro"], amount_minor: 49900, currency: "INR", valid_days: 30 } };
  const sign = (body: string) => crypto.createHmac("sha256", SECRET).update(body).digest("hex");
  const captured = (over: Record<string, unknown> = {}) => JSON.stringify({ event: "payment.captured", created_at: 1, payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 49900, currency: "INR", notes: { user_id: A, plan_code: "pro_month" }, ...over } } } });
  const send = (body: string, sig = sign(body), eventId: string | null = "evt_1") => processRazorpayWebhook(local, local, body, { signature: sig, eventId }, { secret: SECRET, plans: PLANS });

  it("rejects bad signatures without storing anything", async () => {
    expect(verifySignature("x", "00".repeat(32), SECRET)).toBe(false);
    const r = await send(captured(), "ab".repeat(32));
    expect(r).toMatchObject({ status: 401, outcome: "rejected" });
    expect(await local.listJobs({})).toEqual([]);
    expect(await local.activeEntitlements(A, new Date().toISOString())).toEqual([]);
  });
  it("a verified capture grants the plan's entitlement; a replayed delivery changes nothing", async () => {
    expect(await send(captured())).toMatchObject({ status: 200, outcome: "processed" });
    expect(await send(captured())).toMatchObject({ status: 200, outcome: "duplicate" });
    expect(await send(captured(), undefined, "evt_other")).toMatchObject({ outcome: "processed" }); // same payment, new event id: still one entitlement
    const ents = await local.activeEntitlements(A, new Date().toISOString());
    expect(ents).toHaveLength(1);
    expect(await can(local, A, "pro")).toBe(true);
    expect(await can(local, B, "pro")).toBe(false);
  });
  it("ignores mismatched amounts, unknown plans and unknown users (no entitlement)", async () => {
    expect(await send(captured({ amount: 100 }), undefined, "e1")).toMatchObject({ outcome: "ignored" });
    expect(await send(captured({ notes: { user_id: A, plan_code: "free_lunch" } }), undefined, "e2")).toMatchObject({ outcome: "ignored" });
    expect(await send(captured({ notes: { user_id: "00000000-0000-4000-8000-000000000999", plan_code: "pro_month" } }), undefined, "e3")).toMatchObject({ outcome: "ignored" });
    expect(await can(local, A, "pro")).toBe(false);
  });
  it("a full refund revokes the entitlement", async () => {
    await send(captured());
    const refund = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_1", amount: 49900 } } } });
    expect(await send(refund, undefined, "evt_r")).toMatchObject({ outcome: "processed" });
    expect(await can(local, A, "pro")).toBe(false);
    expect((await local.getPayment("razorpay", "pay_1"))!.status).toBe("refunded");
  });
  it("a delivery that failed mid-way is processed again on retry", async () => {
    const failing = Object.create(local) as LocalRepo;
    failing.grantEntitlement = async () => { throw new Error("db down"); };
    const body = captured();
    expect(await processRazorpayWebhook(failing, local, body, { signature: sign(body), eventId: "evt_f" }, { secret: SECRET, plans: PLANS })).toMatchObject({ status: 500, outcome: "failed" });
    expect(await send(body, undefined, "evt_f")).toMatchObject({ outcome: "processed" });
    expect(await can(local, A, "pro")).toBe(true);
  });
  it("with no plans configured (current state), payments grant nothing", async () => {
    const body = captured();
    expect(await processRazorpayWebhook(local, local, body, { signature: sign(body), eventId: "e9" }, { secret: SECRET })).toMatchObject({ outcome: "ignored" });
  });
});

describe("erasure and export", () => {
  it("export returns only the user's data without share token hashes; erasure removes it", async () => {
    await local.upsertProfile(profile(A, "alice", true));
    await createShare(asA(), profile(A, "alice", true), {});
    await local.recordSubmission(A, null, { user_id: A, task_id: "t", kind: "sql", variant_seed: 1, answer: "x", grading: {}, meta: {} }, [{ competency: "sql", level: 2, outcome: "passed", ai_verified: false, source_submission: null, source_kind: "sql", reason: "r", confidence: "high", assessed_at: new Date().toISOString() }]);
    await local.insertSubmission({ user_id: B, task_id: "t", kind: "sql", variant_seed: 1, answer: "b", grading: {}, meta: {} });
    const ex = await asA().exportUser(A);
    expect((ex.submissions as unknown[]).length).toBe(1);
    expect(JSON.stringify(ex)).not.toContain("token_hash");
    await expect(asB().exportUser(A)).rejects.toMatchObject({ code: "not_owner" });
    const counts = await asA().eraseUser(A);
    expect(counts).toMatchObject({ profiles: 1, submissions: 1, evidence: 1, passport_shares: 1 });
    expect(await local.getProfile(A)).toBeNull();
    expect((await local.listSubmissions(B)).length).toBe(1);
  });
});

describe("observability", () => {
  it("redacts secrets and student text from log lines", () => {
    const lines: string[] = [];
    setLogSink((l) => lines.push(l));
    log("info", { op: "t", app_key: "SECRET", sql: "select secret", nested: { authorization: "Bearer x", ok: "fine" } });
    setLogSink(null);
    expect(lines[0]).not.toContain("SECRET");
    expect(lines[0]).not.toContain("select secret");
    expect(lines[0]).not.toContain("Bearer x");
    expect(lines[0]).toContain("fine");
    expect(redact("x".repeat(500)) as string).toHaveLength(301);
  });
});
