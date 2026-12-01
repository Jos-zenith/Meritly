import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { NODE_WORKER_SOURCE } from "./worker-source";
import { log } from "@/lib/obs/log";
import { QUERY_TIMEOUT_MS, SqlJob, SqlResult, SqlRunner } from "./types";

/** Per-worker memory budget for one query (wasm + JS heap); legitimate task queries stay far below it. */
export const QUERY_MEMORY_BYTES = 256e6;
const MEMORY_POLL_MS = 25;
/**
 * If the time-limit timer fires this much later than scheduled, the server's event loop was blocked
 * (overload), so the wall clock no longer says anything about the student's query (QA-022).
 */
const STARVATION_MS = 200;

/**
 * Grading workers allowed to run at once in this process (QA-022). Each sql.js worker is CPU-bound;
 * unbounded parallel workers starve each other, and a correct query then exceeds the time limit by
 * wall clock. Extra runs wait in a queue: the time limit starts only when a job actually runs.
 */
export const MAX_CONCURRENT_WORKERS = Math.max(1, os.availableParallelism() - 1);
let active = 0;
const waiting: (() => void)[] = [];
async function acquire() {
  if (active < MAX_CONCURRENT_WORKERS) { active++; return; }
  await new Promise<void>((r) => waiting.push(r));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else active--;
}

/** Longest a grading worker may take to load sql.js before the run counts as an infrastructure fault. */
const WORKER_START_MS = 15_000;
/** Recent worker start-up times (ms), for diagnostics (`graderStats`). */
const startMs: number[] = [];
export const graderStats = () => ({ active, waiting: waiting.length, max: MAX_CONCURRENT_WORKERS, recentStartMs: startMs.slice(-20) });

/** Thrown when the grader cannot tell a slow query from an overloaded server: an infrastructure fault. */
export class GraderOverloaded extends Error {
  constructor() { super("The grader was overloaded and could not time the query fairly."); }
}

const sqlJsDir = () =>path.join(process.cwd(), "node_modules", "sql.js", "dist");

/**
 * Runs jobs sequentially in a dedicated worker thread. Each job gets its own
 * timer; if a query exceeds the timeout the worker is terminated (sql.js is
 * synchronous, so termination is the only reliable way to stop it) and the
 * remaining jobs are reported as not run, because they run the same query.
 *
 * Fairness under load (QA-022): a reply the worker already sent is always graded on its result,
 * even if the timer fired first because the event loop was blocked; and when the timer itself ran
 * late, an unanswered query is reported as an infrastructure fault (GraderOverloaded → the attempt
 * becomes grading_delayed and is retried), never as the student's time-out.
 */
export const nodeRunner: SqlRunner = {
  async run(jobs: SqlJob[], timeoutMs = QUERY_TIMEOUT_MS): Promise<SqlResult[]> {
    if (!jobs.length) return [];
    const q0 = Date.now();
    await acquire();
    const queued = Date.now() - q0;
    if (queued > 1000) log("warn", { op: "grader.queued", duration_ms: queued, ...graderStats(), recentStartMs: undefined });
    try {
      const results = await runInWorker(jobs, timeoutMs);
      // A time-out counts against the student only if it reproduces (QA-022): under CPU saturation a
      // correct query can exceed the limit by wall clock once; a runaway query exceeds it every time.
      const i = results.findIndex((r) => !r.ok && r.timedOut && r.error === timeLimitMessage(timeoutMs));
      if (i < 0) return results;
      const again = await runInWorker(jobs.slice(i), timeoutMs);
      return [...results.slice(0, i), ...again];
    } finally {
      release();
    }
  },
};

const timeLimitMessage = (timeoutMs: number) => `Query exceeded the ${timeoutMs / 1000}-second time limit (often a missing join condition creating a cross join).`;

async function runInWorker(jobs: SqlJob[], timeoutMs: number): Promise<SqlResult[]> {
    const worker = new Worker(NODE_WORKER_SOURCE, {
      eval: true,
      workerData: { sqlJsPath: path.join(sqlJsDir(), "sql-wasm.js"), wasmPath: path.join(sqlJsDir(), "sql-wasm.wasm") },
    });
    const results: SqlResult[] = [];
    try {
      // Bounded start-up: a worker that never becomes ready (or exits first) is an infrastructure
      // fault, never an indefinite wait that also holds a concurrency slot.
      const t0Start = Date.now();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { cleanup(); reject(new GraderOverloaded()); }, WORKER_START_MS);
        const onMsg = (m: { type: string; error?: string }) => {
          if (m.type === "ready") (cleanup(), resolve());
          if (m.type === "fatal") (cleanup(), reject(new Error(m.error)));
        };
        const onExit = (code: number) => { cleanup(); reject(new Error(`grader worker exited during start-up (code ${code})`)); };
        const cleanup = () => { clearTimeout(timer); worker.off("message", onMsg); worker.off("exit", onExit); worker.off("error", onErr); };
        const onErr = (e: Error) => { cleanup(); reject(e); };
        worker.on("message", onMsg);
        worker.on("exit", onExit);
        worker.on("error", onErr);
      });
      const started = Date.now() - t0Start;
      startMs.push(started);
      if (startMs.length > 100) startMs.shift();
      if (started > 2000) log("warn", { op: "grader.slow_start", duration_ms: started, active, waiting: waiting.length });
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        const t0 = Date.now();
        const res = await new Promise<SqlResult | "timeout" | "memory" | "overloaded">((resolve) => {
          const timer = setTimeout(() => {
            const late = Date.now() - t0 - timeoutMs;
            // Let a reply that is already queued be delivered before deciding (timers run before
            // message delivery in each event-loop turn).
            setImmediate(() => done(late > STARVATION_MS ? "overloaded" : "timeout"));
          }, timeoutMs);
          // Memory watchdog: sql.js is WebAssembly, so a guard-passing query (printf width, nested
          // replace, hex(zeroblob)) can grow the worker by ~1 GB within the time limit. The worker's
          // own heap statistics include its wasm memory and can be read while it is busy.
          const watch = setInterval(() => {
            worker.getHeapStatistics().then((s) => { if (s.external_memory + s.used_heap_size > QUERY_MEMORY_BYTES) done("memory"); }, () => {});
          }, MEMORY_POLL_MS);
          let settled = false;
          function done(r: SqlResult | "timeout" | "memory" | "overloaded") {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearInterval(watch);
            resolve(r);
          }
          worker.once("message", (m: SqlResult & { type: string }) => {
            const { type: _t, ...rest } = m;
            done(rest as SqlResult);
          });
          worker.postMessage(job);
        });
        if (res === "overloaded") throw new GraderOverloaded();
        if (res === "timeout" || res === "memory") {
          // Treated exactly like a time-out: the case fails and the remaining jobs (same query) are not run.
          const msg = res === "timeout"
            ? timeLimitMessage(timeoutMs)
            : `Query exceeded the ${QUERY_MEMORY_BYTES / 1e6} MB memory limit (it builds a very large value or intermediate result).`;
          for (let j = i; j < jobs.length; j++) results.push({ id: jobs[j].id, ok: false, error: msg, ms: res === "timeout" ? timeoutMs : Date.now() - t0, timedOut: true });
          break;
        }
        results.push(res);
      }
    } finally {
      // Bounded: never let a worker that will not stop hold the caller (and its slot).
      await Promise.race([worker.terminate(), new Promise((r) => setTimeout(r, 2000))]);
    }
    return results;
}
