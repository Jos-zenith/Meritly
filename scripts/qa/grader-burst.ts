/**
 * pnpm qa:grader-burst [N] [starve] — N concurrent T1 gradings of the reference solution through the
 * real grader, optionally while the main thread is blocked 108 ms out of every 120 ms (a saturated
 * local store). Every grading must be full marks or an infrastructure fault (retried later), never a
 * wrong grade (QA-022). Local only; no server needed.
 */
import { gradeSqlTask } from "@/lib/grader/harness";
import { gradable } from "@/lib/assessment/private/quickkart";
import { nodeRunner } from "@/lib/grader/runner-node";
import { REF_T1 } from "@/lib/tasks/quickkart/reference";
(async () => {
  const N = Number(process.argv[2] ?? 40);
  const t0 = Date.now(); let done = 0;
  // simulate a saturated local store: block the main thread 108 ms out of every 120 ms
  const starve = process.argv[3] === "starve" ? setInterval(() => { const e = Date.now() + 108; while (Date.now() < e); }, 120) : null;
  const tick = setInterval(() => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s done ${done}/${N}`), 5000);
  const res = await Promise.all(Array.from({ length: N }, (_, i) => gradeSqlTask(gradable("t1_clean"), REF_T1, 1000 + i, nodeRunner).then((g) => { done++; return g; }, (e) => { done++; return String(e); })));
  clearInterval(tick); if (starve) clearInterval(starve);
  const full = res.filter((g) => typeof g !== "string" && g.passed === g.total).length;
  const infra = res.filter((g) => typeof g === "string").length;
  console.log(`N=${N} wall ${((Date.now() - t0) / 1000).toFixed(1)}s full marks ${full}/${N}, infrastructure faults (retried later) ${infra}, wrong grades ${N - full - infra}`, res.filter((g) => typeof g === "string").slice(0, 2));
})();
