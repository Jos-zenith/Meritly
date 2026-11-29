import path from "node:path";
import { Worker } from "node:worker_threads";
import { NODE_WORKER_SOURCE } from "./worker-source";
import { QUERY_TIMEOUT_MS, SqlJob, SqlResult, SqlRunner } from "./types";

const sqlJsDir = () => path.join(process.cwd(), "node_modules", "sql.js", "dist");

/**
 * Runs jobs sequentially in a dedicated worker thread. Each job gets its own
 * timer; if a query exceeds the timeout the worker is terminated (sql.js is
 * synchronous, so termination is the only reliable way to stop it) and the
 * remaining jobs are reported as not run, because they run the same query.
 */
export const nodeRunner: SqlRunner = {
  async run(jobs: SqlJob[], timeoutMs = QUERY_TIMEOUT_MS): Promise<SqlResult[]> {
    if (!jobs.length) return [];
    const worker = new Worker(NODE_WORKER_SOURCE, {
      eval: true,
      workerData: { sqlJsPath: path.join(sqlJsDir(), "sql-wasm.js"), wasmPath: path.join(sqlJsDir(), "sql-wasm.wasm") },
    });
    const results: SqlResult[] = [];
    try {
      await new Promise<void>((resolve, reject) => {
        const onMsg = (m: { type: string; error?: string }) => {
          if (m.type === "ready") (worker.off("message", onMsg), resolve());
          if (m.type === "fatal") reject(new Error(m.error));
        };
        worker.on("message", onMsg);
        worker.once("error", reject);
      });
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        const res = await new Promise<SqlResult | "timeout">((resolve) => {
          const timer = setTimeout(() => resolve("timeout"), timeoutMs);
          worker.once("message", (m: SqlResult & { type: string }) => {
            clearTimeout(timer);
            const { type: _t, ...rest } = m;
            resolve(rest as SqlResult);
          });
          worker.postMessage(job);
        });
        if (res === "timeout") {
          const msg = `Query exceeded the ${timeoutMs / 1000}-second time limit (often a missing join condition creating a cross join).`;
          for (let j = i; j < jobs.length; j++) results.push({ id: jobs[j].id, ok: false, error: msg, ms: timeoutMs, timedOut: true });
          break;
        }
        results.push(res);
      }
    } finally {
      await worker.terminate();
    }
    return results;
  },
};
