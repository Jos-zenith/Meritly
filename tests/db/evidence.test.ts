/**
 * Migration 0006 (evidence engine) against the real SQL on PGlite, Supabase-shaped roles.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { seedUsers, TestDb, U } from "./harness";

describe("0006: evidence lifecycle events and duplicate guard", () => {
  let t: TestDb;
  let sub: string;
  let evA: string;
  beforeAll(async () => {
    t = await TestDb.create();
    await seedUsers(t);
    sub = (await t.sql(`select id from submissions where user_id = $1 limit 1`, [U.a]))[0].id as string;
    evA = (await t.as("service", (q) => q(`insert into evidence (user_id, competency, level, outcome, source_submission, source_kind, reason, confidence) values ($1, 'sql.joins', 3, 'passed', $2, 'viva', 'viva passed', 'medium') returning id`, [U.a, sub]), { commit: true }))[0].id as string;
  });
  const ins = (q: (s: string, p?: unknown[]) => Promise<unknown>, user = U.a, actor = "reviewer:asha", evidence = evA) =>
    q(`insert into evidence_events (evidence_id, user_id, event, reason, actor, rule_version) values ($1, $2, 'accepted', 'answers checked against the recording', $3, 'evidence@1') returning id`, [evidence, user, actor]);

  it("processing the same completed event twice inserts the evidence once (exact repeats are skipped)", async () => {
    const insert = () => t.as("service", (q) => q(`insert into evidence (user_id, competency, level, outcome, source_submission, source_kind, reason, confidence) values ($1, 'sql.aggregation', 2, 'passed', $2, 'sql', 'Passed', 'high')`, [U.a, sub]), { commit: true });
    await insert(); await insert();
    expect((await t.sql(`select count(*)::int as n from evidence where user_id = $1 and competency = 'sql.aggregation' and source_submission = $2`, [U.a, sub]))[0].n).toBe(1);
    // a different outcome for the same submission is a different fact and is kept
    await t.as("service", (q) => q(`insert into evidence (user_id, competency, level, outcome, source_submission, source_kind, reason, confidence) values ($1, 'sql.aggregation', 0, 'failed', $2, 'sql', 'Failed', 'high')`, [U.a, sub]), { commit: true });
    expect((await t.sql(`select count(*)::int as n from evidence where competency = 'sql.aggregation' and source_submission = $1`, [sub]))[0].n).toBe(2);
  });
  it("only the server (service role) records lifecycle events; students read their own and cannot write", async () => {
    await expect(t.as({ user: U.a }, (q) => ins(q))).rejects.toThrow(/permission denied|row-level security/);
    await t.as("service", (q) => ins(q), { commit: true });
    expect(await t.as({ user: U.a }, (q) => q(`select event from evidence_events`))).toEqual([{ event: "accepted" }]);
    expect(await t.as({ user: U.b }, (q) => q(`select event from evidence_events`))).toEqual([]);
  });
  it("an event must name an audited actor and belong to the evidence row's owner", async () => {
    await expect(t.as("service", (q) => ins(q, U.a, "anonymous"))).rejects.toThrow(/check constraint/);
    await expect(t.as("service", (q) => ins(q, U.b))).rejects.toThrow(/does not match/);
  });
  it("events are append-only, also for the service role; the evidence ledger stays append-only", async () => {
    await expect(t.as("service", (q) => q(`update evidence_events set reason = 'rewritten'`), { commit: true })).rejects.toThrow(/append-only/);
    await expect(t.as("service", (q) => q(`delete from evidence_events`), { commit: true })).rejects.toThrow(/append-only/);
    await expect(t.as("service", (q) => q(`update evidence set level = 3 where id = $1`, [evA]), { commit: true })).rejects.toThrow();
  });
  it("erase_user removes events before the evidence they reference", async () => {
    const [r] = await t.as("service", (q) => q(`select erase_user($1) as c`, [U.a]), { commit: true });
    expect((r.c as Record<string, number>).evidence_events).toBeGreaterThan(0);
    expect((await t.sql(`select count(*)::int as n from evidence_events where user_id = $1`, [U.a]))[0].n).toBe(0);
  });
});
