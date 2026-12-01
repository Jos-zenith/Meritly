import type { ExecutionLimits } from "../types";

/** One program execution. Hidden inputs travel in stdin; expected outputs NEVER leave Meritly. */
export interface ExecJob {
  /** caller's id, e.g. "variant:0" */
  id: string;
  language_id: number;
  instance: "ce" | "extra_ce";
  source: string;
  stdin: string;
  limits: ExecutionLimits;
}

/**
 * Normalised execution verdict. Student-attributable: ok, compile_error, runtime_error,
 * time_limit, memory_limit, output_limit. Infrastructure problems are thrown as
 * InfrastructureFailure and never appear here.
 */
export type ExecVerdict = "ok" | "compile_error" | "runtime_error" | "time_limit" | "memory_limit" | "output_limit";

export interface ExecResult {
  id: string;
  verdict: ExecVerdict;
  stdout: string;
  stderr: string;
  compile_output: string;
  exit_code: number | null;
  time_ms: number | null;
  memory_kb: number | null;
  /** provider reference (Judge0 token) for audit */
  provider_ref: string | null;
  /** provider status text, for the audit record only */
  provider_status: string | null;
}

export interface Ticket { id: string; ref: string }

/** Asynchronous executor: submit returns tickets that can be persisted and polled after a restart. */
export interface Executor {
  readonly name: string;
  submit(jobs: ExecJob[]): Promise<Ticket[]>;
  poll(tickets: Ticket[], limits: Record<string, ExecutionLimits>): Promise<{ done: ExecResult[]; pending: Ticket[] }>;
}

/** Python reports syntax problems at run time; they are compile errors for grading purposes. */
export const looksLikeSyntaxError = (stderr: string) => /\b(SyntaxError|IndentationError|TabError)\b/.test(stderr);
export const looksLikeMemoryError = (stderr: string) => /\bMemoryError\b/.test(stderr);
/** Judge0 enforces the output cap as a file-size limit: Python reports "OSError: [Errno 27] File too large" (verified live, 30 Nov 2026). */
export const looksLikeOutputLimit = (stderr: string) => /\[Errno 27\] File too large|SIGXFSZ/.test(stderr);

/** Submit and poll until every job is done or the deadline passes (tickets still pending are returned). */
export async function runToCompletion(ex: Executor, jobs: ExecJob[], opts: { deadlineMs?: number; firstPollMs?: number; maxPollMs?: number; sleep?: (ms: number) => Promise<void> } = {}) {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const limits = Object.fromEntries(jobs.map((j) => [j.id, j.limits]));
  let pending = await ex.submit(jobs);
  const done: ExecResult[] = [];
  const t0 = Date.now();
  let wait = opts.firstPollMs ?? 1000;
  let polls = 0;
  while (pending.length && Date.now() - t0 < (opts.deadlineMs ?? 40_000)) {
    await sleep(wait);
    const r = await ex.poll(pending, limits);
    polls++;
    done.push(...r.done);
    pending = r.pending;
    wait = Math.min(opts.maxPollMs ?? 3000, Math.round(wait * 1.5));
  }
  return { done, pending, polls };
}
