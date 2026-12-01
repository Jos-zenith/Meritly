/**
 * Local Python executor: DEVELOPMENT AND CALIBRATION ONLY.
 *
 * Runs `python -I <file>` in a child process with a wall-clock timeout and an output cap.
 * It is NOT a sandbox: no network, filesystem or memory isolation. It therefore refuses to run in
 * production and requires MERITLY_ALLOW_LOCAL_EXECUTOR=1. Used to validate reference, alternative
 * and defective solutions against hidden suites, and in tests. Student code in production runs
 * only on Judge0.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isProduction } from "@/lib/db/local";
import { InfrastructureFailure, type ExecutionLimits } from "../types";
import { looksLikeMemoryError, looksLikeSyntaxError, type ExecJob, type ExecResult, type Executor, type Ticket } from "./types";

export const localExecutorAllowed = () => !isProduction() && process.env.MERITLY_ALLOW_LOCAL_EXECUTOR === "1";

function runOne(job: ExecJob, python: string): Promise<ExecResult> {
  return new Promise((resolve) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meritly-exec-"));
    const file = path.join(dir, "main.py");
    fs.writeFileSync(file, job.source);
    const t0 = Date.now();
    const child = spawn(python, ["-I", file], { cwd: dir, env: { PATH: process.env.PATH ?? "", SYSTEMROOT: process.env.SYSTEMROOT ?? "", PYTHONHASHSEED: "0" } as unknown as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"] });
    const cap = job.limits.output_kb * 1024;
    let out = "", err = "", over = false, timedOut = false;
    child.stdout.on("data", (d: Buffer) => { if (out.length + d.length > cap) { over = true; out += d.toString("utf8").slice(0, Math.max(0, cap - out.length)); child.kill("SIGKILL"); } else out += d.toString("utf8"); });
    child.stderr.on("data", (d: Buffer) => { if (err.length < 8000) err += d.toString("utf8"); });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, job.limits.wall_seconds * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      const verdict: ExecResult["verdict"] = timedOut ? "time_limit" : over ? "output_limit" : code === 0 ? "ok" : looksLikeSyntaxError(err) ? "compile_error" : looksLikeMemoryError(err) ? "memory_limit" : "runtime_error";
      resolve({ id: job.id, verdict, stdout: out, stderr: err.slice(0, 4000), compile_output: "", exit_code: code, time_ms: Date.now() - t0, memory_kb: null, provider_ref: null, provider_status: `local exit ${code}` });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(job.stdin);
  });
}

export class LocalPythonExecutor implements Executor {
  readonly name = "local-python";
  private results = new Map<string, Promise<ExecResult>>();
  constructor(private python = process.env.PYTHON || "python", private concurrency = Math.max(1, Math.min(4, os.cpus().length - 1))) {
    if (!localExecutorAllowed()) throw new InfrastructureFailure("provider_error", "Local executor is disabled (development only: set MERITLY_ALLOW_LOCAL_EXECUTOR=1 outside production).", false);
  }
  async submit(jobs: ExecJob[]): Promise<Ticket[]> {
    let running = 0;
    const queue: (() => void)[] = [];
    const slot = () => new Promise<void>((r) => (running < this.concurrency ? (running++, r()) : queue.push(() => (running++, r()))));
    const release = () => { running--; queue.shift()?.(); };
    return jobs.map((j) => {
      const ref = crypto.randomUUID();
      this.results.set(ref, slot().then(() => runOne(j, this.python)).finally(release));
      return { id: j.id, ref };
    });
  }
  async poll(tickets: Ticket[], _limits: Record<string, ExecutionLimits>) {
    const done = await Promise.all(tickets.map((t) => this.results.get(t.ref)!));
    for (const t of tickets) this.results.delete(t.ref);
    return { done, pending: [] };
  }
}
