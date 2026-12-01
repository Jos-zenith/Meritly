/**
 * Judge0 execution adapter (execution only: Meritly owns orchestration, comparison and grading).
 *
 * Verified against a live Judge0 CE instance (ce.judge0.com, /about 1.14.0, /statuses,
 * /languages, /config_info) on 30 Nov 2026 and the published docs:
 *   POST /submissions/batch?base64_encoded=true   {submissions: [...]}  -> [{token} | {error...}]  (max 20 per batch on CE)
 *   GET  /submissions/batch?tokens=a,b&base64_encoded=true&fields=...    -> {submissions: [...]}
 *   status ids: 1 In Queue, 2 Processing, 3 Accepted, 4 Wrong Answer, 5 TLE, 6 Compilation Error,
 *               7-12 Runtime Error (SIGSEGV, SIGXFSZ, SIGFPE, SIGABRT, NZEC, Other), 13 Internal Error, 14 Exec Format Error
 *   CE config: wait=true disabled (asynchronous only), network disabled and not user-enableable,
 *              cpu_time_limit max 20 s, wall max 30 s, memory max 2,048,000 KB.
 * Auth: header named by JUDGE0_AUTH_HEADER (default X-Auth-Token) with JUDGE0_AUTH_TOKEN; tokens are
 * never put in URLs. We never send expected_output: hidden expectations stay on Meritly's servers.
 */
import { ProviderError, ProviderHttp } from "@/lib/intel/providers/http";
import { InfrastructureFailure, type ExecutionLimits } from "../types";
import { looksLikeMemoryError, looksLikeOutputLimit, looksLikeSyntaxError, type ExecJob, type ExecResult, type Executor, type Ticket } from "./types";

export interface Judge0Instance { baseUrl: string; authHeader?: string; authToken?: string }
export interface Judge0Config { ce: Judge0Instance | null; extra_ce: Judge0Instance | null }

export const MAX_BATCH = 20;
const FIELDS = "token,stdout,stderr,compile_output,message,exit_code,status,time,memory";

export function judge0ConfigFromEnv(env = process.env): Judge0Config {
  const inst = (url?: string, header?: string, token?: string): Judge0Instance | null => (url ? { baseUrl: url.replace(/\/$/, ""), authHeader: header || "X-Auth-Token", authToken: token } : null);
  return {
    ce: inst(env.JUDGE0_URL, env.JUDGE0_AUTH_HEADER, env.JUDGE0_AUTH_TOKEN),
    extra_ce: inst(env.JUDGE0_EXTRA_URL, env.JUDGE0_EXTRA_AUTH_HEADER ?? env.JUDGE0_AUTH_HEADER, env.JUDGE0_EXTRA_AUTH_TOKEN ?? env.JUDGE0_AUTH_TOKEN),
  };
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const unb64 = (s: unknown) => (typeof s === "string" && s ? Buffer.from(s, "base64").toString("utf8") : "");
const num = (x: unknown) => (x === null || x === undefined || x === "" ? null : Number(x));

/** Map one Judge0 submission to a verdict. Throws for provider-side problems. */
export function normaliseJudge0(id: string, s: Record<string, unknown>, limits: ExecutionLimits): ExecResult | "pending" {
  const status = (s.status ?? {}) as { id?: number; description?: string };
  const sid = Number(status.id);
  if (sid === 1 || sid === 2) return "pending";
  if (sid === 13) throw new InfrastructureFailure("provider_error", `Judge0 internal error: ${String(s.message ?? "").slice(0, 200)}`);
  if (sid === 14) throw new InfrastructureFailure("provider_error", "Judge0 exec format error (language/runtime misconfiguration)", false);
  if (!(sid >= 3 && sid <= 12)) throw new InfrastructureFailure("provider_error", `unknown Judge0 status ${String(status.id)}`);
  let stdout = unb64(s.stdout);
  const stderr = unb64(s.stderr);
  const compile_output = unb64(s.compile_output);
  const memory_kb = num(s.memory);
  const time_ms = s.time === null || s.time === undefined ? null : Math.round(Number(s.time) * 1000);
  let verdict: ExecResult["verdict"];
  if (sid === 3 || sid === 4) verdict = "ok"; // 4 only occurs with expected_output, which we never send
  else if (sid === 5) verdict = "time_limit";
  else if (sid === 6) verdict = "compile_error";
  else if (sid === 8) verdict = "output_limit"; // SIGXFSZ: output file size limit
  else if (looksLikeOutputLimit(stderr)) verdict = "output_limit";
  else if (looksLikeSyntaxError(stderr)) verdict = "compile_error";
  else if (looksLikeMemoryError(stderr) || (memory_kb !== null && limits.memory_kb > 0 && memory_kb >= limits.memory_kb * 0.98)) verdict = "memory_limit";
  else verdict = "runtime_error";
  if (Buffer.byteLength(stdout) > limits.output_kb * 1024) { stdout = stdout.slice(0, limits.output_kb * 1024); verdict = verdict === "ok" ? "output_limit" : verdict; }
  return { id, verdict, stdout, stderr: stderr.slice(0, 4000), compile_output: compile_output.slice(0, 4000), exit_code: num(s.exit_code), time_ms, memory_kb, provider_ref: String(s.token ?? ""), provider_status: status.description ?? null };
}

function infra(e: unknown): InfrastructureFailure {
  if (e instanceof InfrastructureFailure) return e;
  if (e instanceof ProviderError) {
    const kind = e.kind === "unconfigured" || e.kind === "auth" || e.kind === "client" || e.kind === "invalid_response" ? "provider_error" : "provider_unavailable";
    return new InfrastructureFailure(kind, e.message, kind === "provider_unavailable");
  }
  return new InfrastructureFailure("unknown_infrastructure", (e as Error).message);
}

export class Judge0Executor implements Executor {
  readonly name = "judge0";
  constructor(private cfg: Judge0Config, private http: ProviderHttp = new ProviderHttp({ provider: "judge0", timeoutMs: 15_000, retries: 2, minIntervalMs: 100 })) {}

  get configured() { return !!(this.cfg.ce || this.cfg.extra_ce); }

  private inst(which: "ce" | "extra_ce"): Judge0Instance {
    const i = this.cfg[which];
    if (!i) throw new InfrastructureFailure("provider_error", `Judge0 ${which} instance not configured (JUDGE0_${which === "ce" ? "" : "EXTRA_"}URL)`, false);
    return i;
  }
  private headers(i: Judge0Instance) { return i.authToken ? { [i.authHeader ?? "X-Auth-Token"]: i.authToken, "content-type": "application/json" } : { "content-type": "application/json" }; }

  /** Submit in batches of <= 20; a ticket's ref is "<instance>:<token>" so polling survives restarts. */
  async submit(jobs: ExecJob[]): Promise<Ticket[]> {
    const tickets: Ticket[] = [];
    for (const which of ["ce", "extra_ce"] as const) {
      const mine = jobs.filter((j) => j.instance === which);
      for (let i = 0; i < mine.length; i += MAX_BATCH) {
        const chunk = mine.slice(i, i + MAX_BATCH);
        const inst = this.inst(which);
        const body = {
          submissions: chunk.map((j) => ({
            source_code: b64(j.source), language_id: j.language_id, stdin: b64(j.stdin),
            cpu_time_limit: j.limits.cpu_seconds, wall_time_limit: j.limits.wall_seconds, memory_limit: j.limits.memory_kb,
            max_file_size: j.limits.output_kb, redirect_stderr_to_stdout: false, number_of_runs: 1,
          })),
        };
        let res: unknown;
        try {
          res = await this.post(`${inst.baseUrl}/submissions/batch?base64_encoded=true`, body, this.headers(inst));
        } catch (e) { throw infra(e); }
        if (!Array.isArray(res) || res.length !== chunk.length) throw new InfrastructureFailure("provider_error", "unexpected batch response shape");
        res.forEach((r, k) => {
          const token = (r as { token?: string }).token;
          if (!token) throw new InfrastructureFailure("provider_error", `batch item rejected: ${JSON.stringify(r).slice(0, 200)}`, false);
          tickets.push({ id: chunk[k].id, ref: `${which}:${token}` });
        });
      }
    }
    return tickets;
  }

  async poll(tickets: Ticket[], limits: Record<string, ExecutionLimits>) {
    const done: ExecResult[] = [];
    const pending: Ticket[] = [];
    for (const which of ["ce", "extra_ce"] as const) {
      const mine = tickets.filter((t) => t.ref.startsWith(`${which}:`));
      for (let i = 0; i < mine.length; i += MAX_BATCH) {
        const chunk = mine.slice(i, i + MAX_BATCH);
        const inst = this.inst(which);
        const tokens = chunk.map((t) => t.ref.slice(which.length + 1)).join(",");
        let res: { submissions?: Record<string, unknown>[] };
        try {
          res = await this.http.getJson(`${inst.baseUrl}/submissions/batch?tokens=${encodeURIComponent(tokens)}&base64_encoded=true&fields=${FIELDS}`, { headers: this.headers(inst), cache: false });
        } catch (e) { throw infra(e); }
        const subs = res.submissions ?? [];
        chunk.forEach((t, k) => {
          const s = subs[k];
          if (!s) throw new InfrastructureFailure("provider_error", `missing result for ${t.id}`);
          const r = normaliseJudge0(t.id, s, limits[t.id]);
          if (r === "pending") pending.push(t); else done.push(r);
        });
      }
    }
    return { done, pending };
  }

  /** Security check of an instance before use: version >= 1.13.1 and network disabled for submissions. */
  async verifyInstance(which: "ce" | "extra_ce"): Promise<{ ok: boolean; version: string; problems: string[] }> {
    const inst = this.inst(which);
    const about = await this.http.getJson<{ version?: string }>(`${inst.baseUrl}/about`, { headers: this.headers(inst), cache: false });
    const cfg = await this.http.getJson<Record<string, unknown>>(`${inst.baseUrl}/config_info`, { headers: this.headers(inst), cache: false });
    const problems: string[] = [];
    const v = (about.version ?? "0").split(".").map(Number);
    if (v[0] < 1 || (v[0] === 1 && (v[1] < 13 || (v[1] === 13 && (v[2] ?? 0) < 1)))) problems.push(`Judge0 ${about.version} < 1.13.1 (CVE-2024-28185/28189/29021)`);
    if (cfg.enable_network !== false) problems.push("enable_network is not false");
    if (cfg.allow_enable_network !== false) problems.push("submissions may enable network access");
    return { ok: !problems.length, version: about.version ?? "unknown", problems };
  }

  private async post(url: string, body: unknown, headers: Record<string, string>): Promise<unknown> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15_000);
    try {
      const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctl.signal });
      if (r.status === 429) throw new ProviderError("judge0", "rate_limited", "HTTP 429", 429);
      if (r.status === 401 || r.status === 403) throw new ProviderError("judge0", "auth", `HTTP ${r.status}`, r.status);
      if (r.status >= 500) throw new ProviderError("judge0", "server", `HTTP ${r.status}`, r.status);
      if (r.status >= 400) throw new ProviderError("judge0", "client", `HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`, r.status);
      return await r.json();
    } catch (e) {
      if ((e as Error).name === "AbortError") throw new ProviderError("judge0", "timeout", "no response in 15 s");
      throw e;
    } finally { clearTimeout(t); }
  }
}
