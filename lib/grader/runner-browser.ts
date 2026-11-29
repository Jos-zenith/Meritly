"use client";
/**
 * Browser runner for instant "Run" feedback on the visible seed. Runs sql.js in
 * a Web Worker; a runaway query is stopped by terminating the worker. Results
 * here never count: Submit re-grades on the server against hidden seeds.
 */
import { browserWorkerSource } from "./worker-source";
import { QUERY_TIMEOUT_MS, SqlJob, SqlResult, SqlRunner } from "./types";

let worker: Worker | null = null;
let ready: Promise<void> | null = null;

function boot(): Promise<void> {
  if (ready) return ready;
  const blob = new Blob([browserWorkerSource(window.location.origin)], { type: "text/javascript" });
  worker = new Worker(URL.createObjectURL(blob));
  ready = new Promise((resolve, reject) => {
    const w = worker!;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === "ready") { w.removeEventListener("message", onMsg); resolve(); }
      if (e.data?.type === "fatal") reject(new Error(e.data.error));
    };
    w.addEventListener("message", onMsg);
  });
  return ready;
}

function reset() {
  worker?.terminate();
  worker = null;
  ready = null;
}

export const browserRunner: SqlRunner = {
  async run(jobs: SqlJob[], timeoutMs = QUERY_TIMEOUT_MS): Promise<SqlResult[]> {
    await boot();
    const out: SqlResult[] = [];
    for (const job of jobs) {
      const w = worker!;
      const res = await new Promise<SqlResult | "timeout">((resolve) => {
        const t = setTimeout(() => resolve("timeout"), timeoutMs);
        const onMsg = (e: MessageEvent) => {
          if (e.data?.type !== "result" || e.data.id !== job.id) return;
          clearTimeout(t);
          w.removeEventListener("message", onMsg);
          const { type: _type, ...rest } = e.data;
          resolve(rest as SqlResult);
        };
        w.addEventListener("message", onMsg);
        w.postMessage(job);
      });
      if (res === "timeout") {
        reset();
        out.push({ id: job.id, ok: false, error: `Query exceeded the ${timeoutMs / 1000}-second time limit (often a missing join condition creating a cross join).`, ms: timeoutMs, timedOut: true });
        break;
      }
      out.push(res);
    }
    return out;
  },
};

/** Warm the worker (downloads + compiles the wasm) before the first Run. */
export const warmBrowserRunner = () => { boot().catch(() => undefined); };
