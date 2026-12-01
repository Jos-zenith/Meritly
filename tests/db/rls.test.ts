/**
 * Database security and integrity tests against the real migration files (PGlite, Supabase-shaped).
 * Each attack runs as the role PostgREST would use for that caller.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { seedUsers, TestDb, U } from "./harness";

const forge = `insert into evidence (user_id, competency, level, outcome, source_kind, reason, confidence) values ('${U.a}', 'sql.joins', 3, 'passed', 'sql', 'forged', 'high') returning id`;

describe("baseline: the 0001 policies allowed evidence forgery (defect D1)", () => {
  let t: TestDb;
  beforeAll(async () => { t = await TestDb.create("0001_init.sql"); await seedUsers(t); });
  it("a signed-in student could insert L3 'passed' evidence for themselves", async () => {
    const rows = await t.as({ user: U.a }, (q) => q(forge));
    expect(rows).toHaveLength(1);
  });
  it("and rewrite the grading of their own submission", async () => {
    const rows = await t.as({ user: U.a }, (q) => q(`update submissions set grading = '{"passed":99}' where user_id = $1 returning id`, [U.a]));
    expect(rows).toHaveLength(1);
  });
});

describe("after 0003: students read only their own rows and write nothing", () => {
  let t: TestDb;
  let attemptB: string;
  beforeAll(async () => {
    t = await TestDb.create();
    await seedUsers(t);
    attemptB = (await t.sql(`insert into assessment_attempts (assessment_id, assessment_version, user_id, task_id, kind, variant_seed, hidden_seed_commitment, expires_at) values ('da.quickkart.clean', '1.0.0', $1, 't1_clean', 'sql', 7, 'c', now() + interval '1 day') returning id`, [U.b]))[0].id as string;
    await t.sql(`insert into passport_shares (user_id, token_hash) values ($1, repeat('b', 64))`, [U.b]);
    await t.sql(`insert into entitlements (user_id, feature, status, source, source_ref, valid_from) values ($1, 'pro', 'active', 'grant', 'g1', now())`, [U.b]);
  });

  const denied = (p: Promise<unknown>) => expect(p).rejects.toThrow(/permission denied|row-level security/);

  it("cannot forge evidence any more", async () => { await denied(t.as({ user: U.a }, (q) => q(forge))); });
  it("cannot modify grading outcomes", async () => {
    await denied(t.as({ user: U.a }, (q) => q(`update submissions set grading = '{"passed":99}' where user_id = $1`, [U.a])));
  });
  it("cannot insert submissions, vivas, roadmaps or profiles directly", async () => {
    await denied(t.as({ user: U.a }, (q) => q(`insert into submissions (user_id, task_id, answer) values ($1, 't1_clean', 'x')`, [U.a])));
    await denied(t.as({ user: U.a }, (q) => q(`insert into roadmaps (user_id, plan) values ($1, '{}')`, [U.a])));
    await denied(t.as({ user: U.a }, (q) => q(`update profiles set passport_public = true, is_demo = true where id = $1`, [U.a])));
  });
  it("cannot change ownership fields to take over another user's rows", async () => {
    await denied(t.as({ user: U.a }, (q) => q(`update submissions set user_id = $1 where user_id = $2`, [U.a, U.b])));
  });
  it("cannot read another student's profile, submissions, evidence, attempts or shares", async () => {
    const r = await t.as({ user: U.a }, async (q) => ({
      profiles: await q(`select id from profiles`),
      subs: await q(`select user_id from submissions`),
      ev: await q(`select user_id from evidence`),
      attempts: await q(`select id from assessment_attempts`),
      shares: await q(`select id from passport_shares`),
      ent: await q(`select id from entitlements`),
    }));
    expect(r.profiles.map((x) => x.id)).toEqual([U.a]);
    expect(new Set(r.subs.map((x) => x.user_id))).toEqual(new Set([U.a]));
    expect(new Set(r.ev.map((x) => x.user_id))).toEqual(new Set([U.a]));
    expect(r.attempts).toEqual([]);
    expect(r.shares).toEqual([]);
    expect(r.ent).toEqual([]);
  });
  it("reads its own attempt but cannot move it to graded", async () => {
    const own = await t.as({ user: U.b }, (q) => q(`select id, status from assessment_attempts`));
    expect(own).toEqual([{ id: attemptB, status: "issued" }]);
    await denied(t.as({ user: U.b }, (q) => q(`update assessment_attempts set status = 'graded' where id = $1`, [attemptB])));
  });
  it("cannot grant itself a paid entitlement or touch payment records", async () => {
    await denied(t.as({ user: U.a }, (q) => q(`insert into entitlements (user_id, feature, status, source, source_ref, valid_from) values ($1, 'pro', 'active', 'grant', 'x', now())`, [U.a])));
    await denied(t.as({ user: U.a }, (q) => q(`insert into payments (provider, provider_payment_id, user_id, plan_code, amount_minor, currency, status, captured_at) values ('razorpay', 'p', $1, 'pro', 1, 'INR', 'captured', now())`, [U.a])));
    await denied(t.as({ user: U.a }, (q) => q(`select * from payment_events`)));
    await denied(t.as({ user: U.a }, (q) => q(`insert into payment_events (provider, event_id, event_type, signature_valid, payload) values ('razorpay', 'e', 'payment.captured', true, '{}')`)));
  });
  it("cannot call the server-only functions", async () => {
    await expect(t.as({ user: U.a }, (q) => q(`select record_submission($1, null, '{"task_id":"t1_clean"}', '[]')`, [U.a]))).rejects.toThrow(/permission denied/);
    await expect(t.as({ user: U.a }, (q) => q(`select erase_user($1)`, [U.b]))).rejects.toThrow(/permission denied/);
    await expect(t.as({ user: U.a }, (q) => q(`select * from claim_jobs(array['x'], 1, 60, 'w')`))).rejects.toThrow(/permission denied/);
  });
  it("cannot read jobs or the erasure log", async () => {
    await denied(t.as({ user: U.a }, (q) => q(`select * from jobs`)));
    await denied(t.as({ user: U.a }, (q) => q(`select * from erasure_log`)));
  });
  it("anonymous callers see no user data but can read public market data", async () => {
    const r = await t.as("anon", async (q) => ({ p: await q(`select * from profiles`), e: await q(`select * from evidence`), c: await q(`select * from competencies`) }));
    expect(r.p).toEqual([]);
    expect(r.e).toEqual([]);
    expect(r.c).toEqual([]);
    await denied(t.as("anon", (q) => q(`select * from raw_postings`)));
  });
});

describe("after 0003: integrity guarantees hold even for the service role", () => {
  let t: TestDb;
  beforeAll(async () => { t = await TestDb.create(); await seedUsers(t); });

  it("evidence is append-only (no update, no delete)", async () => {
    await expect(t.as("service", (q) => q(`update evidence set level = 3`))).rejects.toThrow(/append-only/);
    await expect(t.as("service", (q) => q(`delete from evidence`))).rejects.toThrow(/append-only/);
  });
  it("a graded submission's answer and grading are immutable; meta may change", async () => {
    await expect(t.as("service", (q) => q(`update submissions set grading = '{"x":1}'`))).rejects.toThrow(/immutable/);
    await expect(t.as("service", (q) => q(`update submissions set answer = 'x'`))).rejects.toThrow(/immutable/);
    const ok = await t.as("service", (q) => q(`update submissions set meta = '{"note":1}' returning id`));
    expect(ok.length).toBe(2);
    await expect(t.as("service", (q) => q(`delete from submissions`))).rejects.toThrow(/cannot be deleted/);
  });
  it("new rows must reference real profiles (FKs enforced for new data)", async () => {
    await expect(t.as("service", (q) => q(`insert into evidence (user_id, competency, level, outcome, source_kind, reason, confidence) values (gen_random_uuid(), 'sql', 2, 'passed', 'sql', 'x', 'high')`))).rejects.toThrow(/foreign key/);
  });
  it("only one open viva per submission", async () => {
    const sid = (await t.sql(`select id from submissions where user_id = $1`, [U.a]))[0].id;
    await expect(t.as("service", async (q) => {
      await q(`insert into viva_sessions (user_id, submission_id) values ($1, $2)`, [U.a, sid]);
      await q(`insert into viva_sessions (user_id, submission_id) values ($1, $2)`, [U.a, sid]);
    })).rejects.toThrow(/viva_one_open|duplicate key/);
  });
});

describe("record_submission: atomic and idempotent grading", () => {
  let t: TestDb;
  beforeAll(async () => { t = await TestDb.create(); await seedUsers(t); });
  const newAttempt = async (status = "grading") => (await t.sql(
    `insert into assessment_attempts (assessment_id, assessment_version, user_id, task_id, kind, variant_seed, hidden_seed_commitment, expires_at, status, answer, submitted_at) values ('da.quickkart.clean', '1.0.0', $1, 't1_clean', 'sql', 1, 'c', now() + interval '1 day', $2, 'select 1', now()) returning id`, [U.a, status]))[0].id as string;
  const sub = JSON.stringify({ task_id: "t1_clean", kind: "sql", variant_seed: 1, answer: "select 1", grading: { passed: 3 }, meta: {} });
  const ev = (level: number) => JSON.stringify([{ competency: "sql.joins", level, outcome: "passed", source_kind: "sql", reason: "r", confidence: "high" }]);

  it("writes submission + evidence + attempt transition together, and replays return the same id", async () => {
    const id = await newAttempt();
    const [r1] = await t.as("service", (q) => q(`select record_submission($1, $2, $3::jsonb, $4::jsonb) as sid`, [U.a, id, sub, ev(2)]), { commit: true });
    const [r2] = await t.as("service", (q) => q(`select record_submission($1, $2, $3::jsonb, $4::jsonb) as sid`, [U.a, id, sub, ev(2)]), { commit: true });
    expect(r2.sid).toBe(r1.sid);
    const st = await t.sql(`select status, submission_id from assessment_attempts where id = $1`, [id]);
    expect(st[0]).toEqual({ status: "graded", submission_id: r1.sid });
    expect((await t.sql(`select count(*)::int as n from evidence where source_submission = $1`, [r1.sid]))[0].n).toBe(1);
  });
  it("rolls everything back when one evidence row is invalid", async () => {
    const id = await newAttempt();
    const before = (await t.sql(`select count(*)::int as n from submissions`))[0].n;
    await expect(t.as("service", (q) => q(`select record_submission($1, $2, $3::jsonb, $4::jsonb)`, [U.a, id, sub, ev(9)]), { commit: true })).rejects.toThrow(/check constraint/);
    expect((await t.sql(`select count(*)::int as n from submissions`))[0].n).toBe(before);
    expect((await t.sql(`select status from assessment_attempts where id = $1`, [id]))[0].status).toBe("grading");
  });
  it("refuses another user's attempt", async () => {
    const id = await newAttempt();
    await expect(t.as("service", (q) => q(`select record_submission($1, $2, $3::jsonb, '[]'::jsonb)`, [U.b, id, sub]))).rejects.toThrow(/attempt_not_found/);
  });
  it("refuses grading an attempt still in 'issued' state", async () => {
    const id = (await t.sql(`insert into assessment_attempts (assessment_id, assessment_version, user_id, task_id, kind, variant_seed, hidden_seed_commitment, expires_at) values ('da.quickkart.clean', '1.0.0', $1, 't1_clean', 'sql', 1, 'c', now() + interval '1 day') returning id`, [U.a]))[0].id;
    await expect(t.as("service", (q) => q(`select record_submission($1, $2, $3::jsonb, '[]'::jsonb)`, [U.a, id, sub]))).rejects.toThrow(/attempt_state:issued/);
  });
  it("table checks reject impossible attempt states", async () => {
    await expect(t.sql(`insert into assessment_attempts (assessment_id, assessment_version, user_id, task_id, kind, variant_seed, hidden_seed_commitment, expires_at, status) values ('da.quickkart.clean', '1.0.0', $1, 't1', 'sql', 1, 'c', now() + interval '1 day', 'graded')`, [U.a])).rejects.toThrow(/check constraint/);
    await expect(t.sql(`insert into assessment_attempts (assessment_id, assessment_version, user_id, task_id, kind, variant_seed, hidden_seed_commitment, expires_at, status) values ('da.quickkart.clean', '1.0.0', $1, 't1', 'sql', 1, 'c', now() + interval '1 day', 'grading')`, [U.a])).rejects.toThrow(/check constraint/);
  });
});

describe("finish_viva: result and L3 evidence in one step", () => {
  it("records once; a repeated call changes nothing", async () => {
    const t = await TestDb.create();
    await seedUsers(t);
    const sid = (await t.sql(`select id from submissions where user_id = $1`, [U.a]))[0].id;
    const vid = (await t.sql(`insert into viva_sessions (user_id, submission_id) values ($1, $2) returning id`, [U.a, sid]))[0].id;
    const ev = JSON.stringify([{ competency: "sql.joins", level: 3, outcome: "passed", source_submission: sid, reason: "viva", confidence: "medium" }]);
    for (let i = 0; i < 2; i++) await t.as("service", (q) => q(`select finish_viva($1, $2, '[]', '{"passed":true}', $3::jsonb)`, [U.a, vid, ev]), { commit: true });
    expect((await t.sql(`select count(*)::int as n from evidence where source_kind = 'viva'`))[0].n).toBe(1);
    await expect(t.as("service", (q) => q(`select finish_viva($1, $2, '[]', '{}', '[]')`, [U.b, vid]))).rejects.toThrow(/viva_not_found/);
  });
});

describe("jobs: leasing, retries and dead-letter", () => {
  it("leases each job once, re-leases expired leases, backs off and dead-letters", async () => {
    const t = await TestDb.create();
    await t.sql(`insert into jobs (kind, idempotency_key, max_attempts) values ('k', 'a', 2), ('k', 'b', 2)`);
    await expect(t.sql(`insert into jobs (kind, idempotency_key) values ('k', 'a')`)).rejects.toThrow(/duplicate key/);
    const run = (sql: string, p: unknown[] = []) => t.as("service", (q) => q(sql, p), { commit: true });
    const w1 = await run(`select id from claim_jobs(array['k'], 1, 60, 'w1')`);
    const w2 = await run(`select id from claim_jobs(array['k'], 5, 60, 'w2')`);
    expect(w1.length + w2.length).toBe(2);
    expect(w1[0].id).not.toBe(w2[0].id);
    expect(await run(`select id from claim_jobs(array['k'], 5, 60, 'w3')`)).toEqual([]);
    // w2 crashes: its lease expires and another worker picks the job up again.
    await t.sql(`update jobs set locked_until = now() - interval '1 second' where locked_by = 'w2'`);
    const again = await run(`select id, attempts from claim_jobs(array['k'], 5, 60, 'w3')`);
    expect(again).toEqual([{ id: w2[0].id, attempts: 2 }]);
    expect((await run(`select complete_job($1, 'w2') as ok`, [w2[0].id]))[0].ok).toBeNull(); // stale worker cannot complete
    expect((await run(`select fail_job($1, 'w3', 'boom') as s`, [w2[0].id]))[0].s).toBe("dead"); // attempts 2 = max
    expect((await run(`select fail_job($1, 'w1', 'flaky') as s`, [w1[0].id]))[0].s).toBe("failed");
    const f = await t.sql(`select status, run_after > now() as later from jobs where id = $1`, [w1[0].id]);
    expect(f[0]).toEqual({ status: "failed", later: true });
  });
});

describe("erase_user (DPDP erasure)", () => {
  it("removes all of one user's data, keeps payments unlinked, logs only a hash, leaves others intact", async () => {
    const t = await TestDb.create();
    await seedUsers(t);
    await t.sql(`insert into payments (provider, provider_payment_id, user_id, plan_code, amount_minor, currency, status, captured_at) values ('razorpay', 'pay_1', $1, 'pro', 100, 'INR', 'captured', now())`, [U.a]);
    const [r] = await t.as("service", (q) => q(`select erase_user($1) as c`, [U.a]), { commit: true });
    expect(r.c).toMatchObject({ evidence: 1, submissions: 1, profiles: 1, payments_unlinked: 1 });
    expect(await t.sql(`select * from profiles where id = $1`, [U.a])).toEqual([]);
    expect((await t.sql(`select user_id from payments`))[0].user_id).toBeNull();
    expect((await t.sql(`select count(*)::int as n from evidence where user_id = $1`, [U.b]))[0].n).toBe(1);
    const log = await t.sql(`select subject_hash, counts from erasure_log`);
    expect(log[0].subject_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(log)).not.toContain(U.a);
  });
});

describe("migration safety on existing data", () => {
  it("0003 applies over legacy rows (including an orphan) without changing them; new orphans are refused", async () => {
    const t = await TestDb.create("0002_market_intelligence.sql");
    await seedUsers(t);
    await t.sql(`insert into evidence (user_id, competency, level, outcome, source_kind, reason, confidence) values (gen_random_uuid(), 'sql', 2, 'passed', 'sql', 'legacy orphan', 'high')`);
    const before = await t.sql(`select id, user_id, competency, level from evidence order by id`);
    await t.migrate("0003_backend_foundation.sql");
    expect(await t.sql(`select id, user_id, competency, level from evidence order by id`)).toEqual(before);
    await expect(t.sql(`insert into evidence (user_id, competency, level, outcome, source_kind, reason, confidence) values (gen_random_uuid(), 'sql', 2, 'passed', 'sql', 'new orphan', 'high')`)).rejects.toThrow(/foreign key/);
  });
  it("0002 snapshots are immutable", async () => {
    const t = await TestDb.create();
    await t.sql(`insert into market_snapshots_v2 (id, as_of, family, segment, geography, n, displayable, body) values ('s', now(), 'data_analyst', 'all', 'India', 1, false, '{}')`);
    await expect(t.sql(`update market_snapshots_v2 set n = 2`)).rejects.toThrow(/immutable/);
    await expect(t.sql(`delete from market_snapshots_v2`)).rejects.toThrow(/immutable/);
  });
});
