import { describe, expect, it } from "vitest";
import { nodeRunner } from "@/lib/grader/runner-node";
import { gradeSqlTask, runVisible, visibleDataset } from "@/lib/grader/harness";
import { gradable } from "@/lib/assessment/private/quickkart";
import { gradeAuditWitnesses } from "@/lib/grader/audit-witness";
import { guardSql } from "@/lib/grader/guard";
import { compareTables } from "@/lib/grader/compare";
import { T1, T2 } from "@/lib/tasks/catalog";
import { PRIYA_T2, REF_T1, REF_T2_STRETCH } from "@/lib/tasks/quickkart/reference";
import { AI_QUERY } from "@/lib/tasks/audit";
import { oracleT2 } from "@/lib/tasks/quickkart/oracle";

const SEED = 424242;

describe("guard", () => {
  it("rejects DDL and DML", () => {
    for (const q of ["DROP TABLE orders", "DELETE FROM orders", "INSERT INTO orders VALUES (1)", "CREATE TABLE x(a)", "PRAGMA table_info(orders)", "UPDATE orders SET status='x'"]) {
      expect(guardSql(q).ok).toBe(false);
    }
  });
  it("rejects multiple statements and recursive CTEs", () => {
    expect(guardSql("SELECT 1; DROP TABLE orders").ok).toBe(false);
    expect(guardSql("WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM r) SELECT * FROM r").ok).toBe(false);
  });
  it("allows SELECT/WITH and ignores keywords inside strings and comments", () => {
    expect(guardSql("SELECT 'drop table' AS x -- delete\n").ok).toBe(true);
    expect(guardSql("WITH a AS (SELECT 1 AS x) SELECT * FROM a;").ok).toBe(true);
  });
});

describe("compare", () => {
  it("ignores row order, matches columns case-insensitively, float tolerance 0.01", () => {
    const exp = { columns: ["category", "net_revenue"], rows: [["A", 10.0], ["B", 20.5]] };
    expect(compareTables({ columns: ["CATEGORY", "Net_Revenue", "extra"], rows: [["b", 20.504, 1], ["A", 10, 2]] }, exp).pass).toBe(true);
    expect(compareTables({ columns: ["category", "net_revenue"], rows: [["A", 10.02], ["B", 20.5]] }, exp).pass).toBe(false);
  });
});

describe("hidden-test grading (sql.js)", () => {
  it("reference T1 passes every hidden test", async () => {
    const g = await gradeSqlTask(gradable(T1.id), REF_T1, SEED, nodeRunner);
    expect(g.tests.map((t) => [t.id, t.status])).toEqual(gradable(T1.id).tests.map((t) => [t.id, "pass"]));
    expect(g.competencies.every((c) => c.outcome === "passed")).toBe(true);
  });

  it("reference T2 (with stretch) passes every hidden test", async () => {
    const g = await gradeSqlTask(gradable(T2.id), REF_T2_STRETCH, SEED, nodeRunner);
    for (const t of g.tests) expect([t.id, t.status, t.diagnosis_hint]).toEqual([t.id, "pass", null]);
  });

  it("a fan-out query fails exactly the fan-out trap test (plus the end-to-end test that contains every trap)", async () => {
    const g = await gradeSqlTask(gradable(T2.id), PRIYA_T2, SEED, nodeRunner);
    const failed = g.tests.filter((t) => t.status === "fail").map((t) => t.id).sort();
    expect(failed).toEqual(["t2_full", "t2_refund_fanout"]);
    const fan = g.tests.find((t) => t.id === "t2_refund_fanout")!;
    expect(fan.hint_source).toBe("signature");
    expect(fan.diagnosis_hint).toMatch(/fan-out/);
    expect(g.tests.find((t) => t.id === "t2_stretch_mom")!.status).toBe("skipped");
    const comp = Object.fromEntries(g.competencies.map((c) => [c.competency, c.outcome]));
    expect(comp["sql.aggregation_grain"]).toBe("failed");
    expect(comp["sql.aggregation"]).toBe("passed");
    expect(comp["sql.window_functions"]).toBe("skipped");
  });

  it("the fan-out query passes the visible seed (which has no multi-refund orders)", async () => {
    const v = await runVisible(gradable(T2.id), PRIYA_T2, SEED, nodeRunner);
    expect(v.check?.pass).toBe(true);
  });

  it("a hard-coded answer passes the visible seed but fails the hidden seeds", async () => {
    const exp = oracleT2(visibleDataset(SEED));
    const values = exp.rows.map((r) => `SELECT '${r[0]}' AS category, ${r[1]} AS net_revenue`).join(" UNION ALL ");
    const v = await runVisible(gradable(T2.id), values, SEED, nodeRunner);
    expect(v.check?.pass).toBe(true);
    const g = await gradeSqlTask(gradable(T2.id), values, SEED, nodeRunner);
    expect(g.passed).toBe(0);
  });

  it("DDL is rejected by the grader without running", async () => {
    const g = await gradeSqlTask(gradable(T1.id), "DROP TABLE orders", SEED, nodeRunner);
    expect(g.guard_error).toMatch(/SELECT or WITH/);
    expect(g.passed).toBe(0);
  });

  it("a runaway cross join is stopped by the 2-second timeout", async () => {
    const q = "SELECT COUNT(*) FROM order_items a, order_items b, order_items c, order_items d, order_items e";
    const t0 = Date.now();
    const g = await gradeSqlTask(gradable(T1.id), q, SEED, nodeRunner);
    expect(Date.now() - t0).toBeLessThan(6000);
    expect(g.tests[0].status).toBe("error");
    expect(g.tests[0].diagnosis_hint).toMatch(/time limit/);
  });
});

describe("audit witnesses", () => {
  const fixD1 = (q: string) => q.replace("SUM(line_value) - discount -", "SUM(line_value) - COALESCE(discount, 0) -");
  const fixD3 = (q: string) => q.replace("WHERE strftime('%Y-%m', created_at) = '2026-10'", "WHERE strftime('%Y-%m', created_at) = '2026-10' AND status <> 'cancelled'");
  const fixD2 = (q: string) => q
    .replace("         r.amount AS refund_amount\n", "         COALESCE(r.refunds, 0) AS refund_amount\n")
    .replace("LEFT JOIN refunds r ON r.order_id = o.order_id", "LEFT JOIN (SELECT order_id, SUM(amount) AS refunds FROM refunds GROUP BY order_id) r ON r.order_id = o.order_id")
    .replace("COALESCE(SUM(refund_amount), 0)", "MAX(refund_amount)");

  const fixed = async (q: string) => Object.fromEntries((await gradeAuditWitnesses(q, nodeRunner)).witnesses.map((w) => [w.defect, w.fixed]));

  it("the AI query fails all three witnesses", async () => {
    expect(await fixed(AI_QUERY)).toEqual({ D1: false, D2: false, D3: false });
  });
  it("fixing D2 alone passes only the D2 witness", async () => {
    expect(await fixed(fixD2(AI_QUERY))).toEqual({ D1: false, D2: true, D3: false });
  });
  it("fixing D1 alone passes only D1; D3 alone passes only D3", async () => {
    expect(await fixed(fixD1(AI_QUERY))).toEqual({ D1: true, D2: false, D3: false });
    expect(await fixed(fixD3(AI_QUERY))).toEqual({ D1: false, D2: false, D3: true });
  });
  it("fixing all three passes all witnesses", async () => {
    expect(await fixed(fixD3(fixD2(fixD1(AI_QUERY))))).toEqual({ D1: true, D2: true, D3: true });
  });
});
