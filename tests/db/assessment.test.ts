/**
 * Migration 0004 (assessment engine) against the real SQL on PGlite, Supabase-shaped roles.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { seedUsers, TestDb, U } from "./harness";

const insertAttempt = (t: TestDb, opts: { status?: string; version?: string | null } = {}) => {
  const status = opts.status ?? "executing";
  const submitted = status !== "issued";
  return t.sql(
    `insert into assessment_attempts (assessment_id, assessment_version, suite_version, dataset_version, grading_version, executor, user_id, task_id, kind, variant_seed, hidden_seed_commitment, expires_at, status, answer, submitted_at)
     values ('be.order_api', $3, 'order-api-suite@1.0.0', 'order-api-sessions@1.0.0', 'order-api-grading@1.0.0', 'judge0', $1, 'be.order_api', 'code', 0, 'c', now() + interval '1 day', $2, $4, $5) returning id`,
    [U.a, status, opts.version === undefined ? "1.0.0" : opts.version, submitted ? "class OrderService: pass" : null, submitted ? new Date().toISOString() : null],
  ).then((r) => r[0].id as string);
};

const sub = JSON.stringify({ task_id: "be.order_api", kind: "code", variant_seed: 0, answer: "class OrderService: pass", grading: { kind: "code", assessment: { score: 40 } }, meta: {} });
const ev = (level: number) => JSON.stringify([{ competency: "rest_api", level, outcome: level ? "passed" : "failed", source_kind: "code", reason: "r", confidence: "high", provenance: { assessment: "be.order_api@1.0.0", suite: "order-api-suite@1.0.0" } }]);
const result = (score = 40) => JSON.stringify({
  assessment_id: "be.order_api", assessment_version: "1.0.0", suite_version: "order-api-suite@1.0.0", dataset_version: "order-api-sessions@1.0.0", grading_version: "order-api-grading@1.0.0",
  executor: "judge0", score, passed: false, dimensions: [], raw_outcomes: { executions: [{ stdout_head: "HIDDEN" }] }, execution_meta: {},
});
const record = (t: TestDb, id: string, evidence = ev(2), res = result()) =>
  t.as("service", (q) => q(`select record_submission_v2($1, $2, $3::jsonb, $4::jsonb, $5::jsonb) as sid`, [U.a, id, sub, evidence, res]), { commit: true });

describe("0004: attempts pin their version for life", () => {
  let t: TestDb;
  beforeAll(async () => { t = await TestDb.create(); await seedUsers(t); });

  it("new attempts must pin assessment id and version", async () => {
    await expect(insertAttempt(t, { version: null, status: "issued" })).rejects.toThrow(/attempts_version_pinned/);
  });
  it("version, suite, dataset, grading, seeds and answer cannot change mid-attempt (even for the service role)", async () => {
    const id = await insertAttempt(t, { status: "queued" });
    for (const set of ["assessment_version = '2.0.0'", "suite_version = 'x'", "dataset_version = 'x'", "grading_version = 'x'", "hidden_seed_commitment = 'x'", "answer = 'changed'"]) {
      await expect(t.as("service", (q) => q(`update assessment_attempts set ${set} where id = $1`, [id]), { commit: true })).rejects.toThrow(/immutable/);
    }
    // state transitions and execution bookkeeping remain possible
    await t.as("service", (q) => q(`update assessment_attempts set status = 'executing', execution_state = '{"tickets":[]}' where id = $1`, [id]), { commit: true });
    expect((await t.sql(`select status from assessment_attempts where id = $1`, [id]))[0].status).toBe("executing");
  });
  it("accepts the asynchronous states; rejects queued without a saved answer", async () => {
    await insertAttempt(t, { status: "queued" });
    await expect(t.sql(
      `insert into assessment_attempts (assessment_id, assessment_version, user_id, task_id, kind, variant_seed, hidden_seed_commitment, expires_at, status) values ('be.order_api', '1.0.0', $1, 'be.order_api', 'code', 0, 'c', now() + interval '1 day', 'queued')`, [U.a],
    )).rejects.toThrow(/check constraint/);
  });
  it("a student cannot move their own attempt forward", async () => {
    const id = await insertAttempt(t, { status: "issued" });
    const r = await t.as({ user: U.a }, (q) => q(`update assessment_attempts set status = 'queued' where id = $1 returning id`, [id])).then((rows) => rows, (e: Error) => e);
    if (r instanceof Error) expect(r.message).toMatch(/permission denied|row-level security/);
    else expect(r).toEqual([]);
    expect((await t.sql(`select status from assessment_attempts where id = $1`, [id]))[0].status).toBe("issued");
  });
});

describe("0004: record_submission_v2 is atomic and keeps raw outcomes server-side", () => {
  let t: TestDb;
  beforeAll(async () => { t = await TestDb.create(); await seedUsers(t); });

  it("writes submission + evidence with provenance + raw result + graded attempt; replays return the same id", async () => {
    const id = await insertAttempt(t);
    const [r1] = await record(t, id);
    const [r2] = await record(t, id);
    expect(r2.sid).toBe(r1.sid);
    expect((await t.sql(`select status, submission_id from assessment_attempts where id = $1`, [id]))[0]).toEqual({ status: "graded", submission_id: r1.sid });
    expect((await t.sql(`select provenance->>'suite' as s from evidence where source_submission = $1`, [r1.sid]))[0].s).toBe("order-api-suite@1.0.0");
    expect((await t.sql(`select count(*)::int as n from assessment_results where attempt_id = $1`, [id]))[0].n).toBe(1);
  });
  it("rolls back everything when the raw result is invalid (score out of range)", async () => {
    const id = await insertAttempt(t);
    const before = (await t.sql(`select count(*)::int as n from submissions`))[0].n;
    await expect(record(t, id, ev(2), result(140))).rejects.toThrow(/check constraint|out of range|overflow/);
    expect((await t.sql(`select count(*)::int as n from submissions`))[0].n).toBe(before);
    expect((await t.sql(`select status from assessment_attempts where id = $1`, [id]))[0].status).toBe("executing");
  });
  it("can be recorded after an infrastructure failure, but not from queued", async () => {
    const failed = await insertAttempt(t, { status: "grading_failed" });
    expect((await record(t, failed))[0].sid).toBeTruthy();
    const queued = await insertAttempt(t, { status: "queued" });
    await expect(record(t, queued)).rejects.toThrow(/attempt_state:queued/);
  });
  it("students and anonymous callers cannot read raw results or call the function", async () => {
    const id = await insertAttempt(t);
    await expect(t.as({ user: U.a }, (q) => q(`select raw_outcomes from assessment_results`))).rejects.toThrow(/permission denied/);
    await expect(t.as({ user: U.a }, (q) => q(`select record_submission_v2($1, $2, $3::jsonb, '[]'::jsonb, null)`, [U.a, id, sub]))).rejects.toThrow(/permission denied/);
    await expect(t.as("anon", (q) => q(`select count(*) from assessment_results`))).rejects.toThrow(/permission denied/);
  });
  it("raw results are immutable, also for the service role", async () => {
    await expect(t.as("service", (q) => q(`update assessment_results set score = 100`), { commit: true })).rejects.toThrow(/immutable/);
    await expect(t.as("service", (q) => q(`delete from assessment_results`), { commit: true })).rejects.toThrow(/immutable/);
  });
  it("erase_user removes raw results with the rest of the user's data", async () => {
    const [r] = await t.as("service", (q) => q(`select erase_user($1) as c`, [U.a]), { commit: true });
    expect((r.c as Record<string, number>).assessment_results).toBeGreaterThan(0);
    expect((await t.sql(`select count(*)::int as n from assessment_results where user_id = $1`, [U.a]))[0].n).toBe(0);
  });
});
