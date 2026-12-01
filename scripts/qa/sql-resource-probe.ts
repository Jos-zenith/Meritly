/**
 * QA probe (Persona 08, local only): does a guard-passing query exhaust memory or block the
 * server? Runs each query through the real guard and the real worker runner, sampling process RSS.
 * Usage: pnpm tsx scripts/qa/sql-resource-probe.ts
 */
import { guardSql } from "@/lib/grader/guard";
import { nodeRunner } from "@/lib/grader/runner-node";
import { MAX_ROWS } from "@/lib/grader/types";

import type { SqlJob } from "@/lib/grader/types";

const SCHEMA: SqlJob["schema"] = [["orders", [["x", "INTEGER"]] as const]];
const TABLES: SqlJob["tables"] = { orders: Array.from({ length: 50 }, (_, i) => [i]) };

const QUERIES: [string, string][] = [
  ["zeroblob 900 MB", "SELECT length(zeroblob(900000000)) AS n"],
  ["hex(zeroblob 200 MB) -> 400 MB text", "SELECT length(hex(zeroblob(200000000))) AS n"],
  ["group_concat over 50^4 rows", "SELECT length(group_concat(a.x || '-' || b.x || '-' || c.x || '-' || d.x)) AS n FROM orders a, orders b, orders c, orders d"],
  ["sorted 50^4 cross join", "SELECT a.x, b.x, c.x, d.x FROM orders a, orders b, orders c, orders d ORDER BY random()"],
  ["printf width 500M", "SELECT length(printf('%500000000d', 1)) AS n"],
];

const mb = (n: number) => Math.round(n / 1e6);

async function main() {
  const base = process.memoryUsage().rss;
  console.log(`baseline rss ${mb(base)} MB; timeout per query from runner; MAX_ROWS ${MAX_ROWS}`);
  for (const [label, sql] of QUERIES) {
    const g = guardSql(sql);
    if (!g.ok) { console.log(`${label}: BLOCKED by guard (${g.error})`); continue; }
    let peak = process.memoryUsage().rss;
    const tick = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
    // event-loop responsiveness: the main thread must keep ticking while the worker runs
    let maxLag = 0, last = Date.now();
    const lag = setInterval(() => { const now = Date.now(); maxLag = Math.max(maxLag, now - last - 10); last = now; }, 10);
    const t0 = Date.now();
    let outcome: string;
    try {
      const [r] = await nodeRunner.run([{ id: "q", schema: SCHEMA, tables: TABLES, sql, maxRows: MAX_ROWS }]);
      outcome = r.ok ? `ok rows=${(r as { rows?: unknown[] }).rows?.length ?? "?"}` : `error: ${String((r as { error?: string }).error).slice(0, 90)}`;
    } catch (e) {
      outcome = `THREW: ${String(e).slice(0, 120)}`;
    }
    clearInterval(tick); clearInterval(lag);
    console.log(`${label}: ${outcome} | ${Date.now() - t0} ms | peak rss +${mb(peak - base)} MB | max event-loop lag ${maxLag} ms`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
