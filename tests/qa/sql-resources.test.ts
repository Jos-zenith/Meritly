import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { guardSql } from "@/lib/grader/guard";
import { GraderOverloaded, nodeRunner, QUERY_MEMORY_BYTES } from "@/lib/grader/runner-node";
import { MAX_ROWS, type SqlJob } from "@/lib/grader/types";

/** Regression for QA-005 (Persona 08): guard-passing queries could grow the SQL worker by ~1 GB. */
const SCHEMA: SqlJob["schema"] = [["orders", [["x", "INTEGER"]] as const]];
const TABLES: SqlJob["tables"] = { orders: Array.from({ length: 50 }, (_, i) => [i]) };
const job = (sql: string): SqlJob => ({ id: "q", schema: SCHEMA, tables: TABLES, sql, maxRows: MAX_ROWS });

describe("SQL worker resource limits", () => {
  it.each([
    ["printf width", "SELECT length(printf('%500000000d', 1)) AS n"],
    ["hex(zeroblob)", "SELECT length(hex(zeroblob(200000000))) AS n"],
    ["padded text through trim/upper", "SELECT length(upper(trim(printf('%400000000s', 'x')))) AS n"],
  ])("a memory-amplifying query (%s) passes the guard but is stopped before it can exhaust memory", async (_l, sql) => {
    expect(guardSql(sql).ok).toBe(true);
    const [r] = await nodeRunner.run([job(sql)]);
    expect(r.ok).toBe(false);
    // Which limit fires first depends on CPU speed (under parallel test load, the time limit can win).
    expect(!r.ok && r.error).toMatch(new RegExp(`${QUERY_MEMORY_BYTES / 1e6} MB memory limit|second time limit`));
  }, 30_000);

  it("ordinary queries are unaffected, and a breach fails only the remaining jobs of that run", async () => {
    const rs = await nodeRunner.run([job("SELECT count(*) AS n FROM orders"), job("SELECT length(printf('%500000000d', 1)) AS n")]);
    expect(rs[0]).toMatchObject({ ok: true, rows: [[50]] });
    expect(rs[1].ok).toBe(false);
  }, 20_000);

  /**
   * Block this thread for `forMs`, starting 30 ms after the next job is handed to the worker, as a
   * burst of synchronous store reads does under load. The worker keeps running on its own thread.
   */
  function blockDuringNextJob(forMs: number) {
    const post = Worker.prototype.postMessage;
    vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (this: Worker, msg: unknown, ...rest: unknown[]) {
      if (msg && typeof msg === "object" && "sql" in msg) setTimeout(() => { const end = Date.now() + forMs; while (Date.now() < end); }, 30);
      return (post as (...a: unknown[]) => void).call(this, msg, ...rest);
    });
  }
  afterEach(() => vi.restoreAllMocks());

  it("QA-022: a correct query whose reply arrived while the event loop was blocked is graded, not timed out", async () => {
    blockDuringNextJob(2600);
    const [r] = await nodeRunner.run([job("SELECT count(*) AS n FROM orders a, orders b, orders c, orders d WHERE (a.x + b.x + c.x) % 7 = 0")]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  }, 20_000);

  it("QA-022: an unanswered query while the event loop was blocked is an infrastructure fault, not the student's time-out", async () => {
    blockDuringNextJob(2600);
    await expect(nodeRunner.run([job("SELECT count(*) FROM orders a, orders b, orders c, orders d, orders e")])).rejects.toBeInstanceOf(GraderOverloaded);
  }, 20_000);

  it("QA-022: a runaway query still fails as a time-out, but only after the time-out reproduces in a fresh worker", async () => {
    const t0 = Date.now();
    const [r] = await nodeRunner.run([job("SELECT count(*) FROM orders a, orders b, orders c, orders d, orders e")]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.timedOut).toBe(true);
    expect(!r.ok && r.error).toMatch(/2-second time limit/);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(4000); // two full time limits: confirmed, not a one-off
  }, 30_000);

  it("the memory limit stops a fast-allocating query, and a memory breach is not re-run", async () => {
    const [r] = await nodeRunner.run([job("SELECT length(printf('%500000000d', 1)) AS n")]);
    expect(!r.ok && r.error).toMatch(new RegExp(`${QUERY_MEMORY_BYTES / 1e6} MB memory limit`));
    expect(!r.ok && r.ms).toBeLessThan(2000); // stopped by memory, inside the first time limit
  }, 20_000);
});
