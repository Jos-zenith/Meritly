/**
 * Migration 0005 (AI layer) against the real SQL on PGlite, Supabase-shaped roles.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { seedUsers, TestDb, U } from "./harness";

const insertEval = (t: TestDb, sub: string, status = "ok") => t.as("service", (q) => q(
  `insert into ai_evaluations (user_id, target_kind, target_id, feature, provider, model, prompt_version, schema_version, rubric_version, input_ref, status, review_status, student_input, output, usage)
   values ($1, 'submission', $2, 'explanation_eval', 'anthropic', 'claude-sonnet-5-5', 'explain-eval@1', 'ExplanationEval@1', 'explain-rubric@1', 'ref', $3, 'pending', 'my explanation', '{"feedback":"x"}', '{"input_tokens":10}') returning id`, [U.a, sub, status]), { commit: true }).then((r) => r[0].id as string);

describe("0005: ai_evaluations", () => {
  let t: TestDb;
  let sub: string;
  beforeAll(async () => {
    t = await TestDb.create();
    await seedUsers(t);
    sub = (await t.sql(`select id from submissions where user_id = $1 limit 1`, [U.a]))[0].id as string;
  });

  it("the call log has the governance columns", async () => {
    const cols = (await t.sql(`select column_name from information_schema.columns where table_name = 'llm_calls'`)).map((r) => r.column_name);
    expect(cols).toEqual(expect.arrayContaining(["provider", "prompt_version", "error_class", "cost_usd"]));
  });
  it("students read only their own evaluations and cannot write any", async () => {
    const id = await insertEval(t, sub);
    expect(await t.as({ user: U.a }, (q) => q(`select id from ai_evaluations where id = $1`, [id]))).toHaveLength(1);
    expect(await t.as({ user: U.b }, (q) => q(`select id from ai_evaluations where id = $1`, [id]))).toHaveLength(0);
    await expect(t.as({ user: U.a }, (q) => q(`insert into ai_evaluations (user_id, target_kind, target_id, feature, provider, model, prompt_version, schema_version, input_ref, status, student_input) values ($1, 'submission', $2, 'f', 'p', 'm', 'v', 's', 'r', 'ok', 'x')`, [U.a, sub]))).rejects.toThrow(/permission denied|row-level security/);
    await expect(t.as({ user: U.a }, (q) => q(`update ai_evaluations set status = 'ok' where id = $1`, [id]))).rejects.toThrow(/permission denied/);
    await expect(t.as("anon", (q) => q(`select count(*) from ai_evaluations`))).resolves.toEqual([{ count: 0 }]);
  });
  it("append-only: output and versions are immutable even for the service role; only review_status may change", async () => {
    const id = await insertEval(t, sub);
    await expect(t.as("service", (q) => q(`update ai_evaluations set output = '{"feedback":"rewritten"}' where id = $1`, [id]), { commit: true })).rejects.toThrow(/immutable/);
    await expect(t.as("service", (q) => q(`update ai_evaluations set prompt_version = 'explain-eval@9' where id = $1`, [id]), { commit: true })).rejects.toThrow(/immutable/);
    await t.as("service", (q) => q(`update ai_evaluations set review_status = 'reviewed' where id = $1`, [id]), { commit: true });
    expect((await t.sql(`select review_status from ai_evaluations where id = $1`, [id]))[0].review_status).toBe("reviewed");
    await expect(t.as("service", (q) => q(`delete from ai_evaluations where id = $1`, [id]), { commit: true })).rejects.toThrow(/append-only/);
  });
  it("rejects unknown statuses and evaluations of a non-existent submission", async () => {
    await expect(insertEval(t, sub, "definitely_correct")).rejects.toThrow(/check constraint/);
    await expect(insertEval(t, "00000000-0000-4000-8000-000000000999")).rejects.toThrow(/foreign key/);
  });
  it("erase_user removes the user's AI evaluations", async () => {
    await insertEval(t, sub);
    const [r] = await t.as("service", (q) => q(`select erase_user($1) as c`, [U.a]), { commit: true });
    expect((r.c as Record<string, number>).ai_evaluations).toBeGreaterThan(0);
    expect((await t.sql(`select count(*)::int as n from ai_evaluations where user_id = $1`, [U.a]))[0].n).toBe(0);
  });
});
