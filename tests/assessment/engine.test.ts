/**
 * Assessment engine: grading rules, feedback, evidence adapter, Judge0 adapter (fake HTTP), hidden
 * suites (Order API, fraud ML) with fake executors, and the asynchronous code-attempt lifecycle.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { caseOutcome, competencyResults, grade, validateRules } from "@/lib/assessment/grading";
import { buildFeedback } from "@/lib/assessment/feedback";
import { evidenceFromGrade } from "@/lib/assessment/evidence";
import { ASSESSMENTS, FRAUD_ML_V1, ORDER_API_V1 } from "@/lib/assessment/registry";
import { InfrastructureFailure, type CaseMeta, type GradingRules } from "@/lib/assessment/types";
import { Judge0Executor, normaliseJudge0 } from "@/lib/assessment/executors/judge0";
import type { ExecJob, ExecResult, Executor, Ticket } from "@/lib/assessment/executors/types";
import { runToCompletion } from "@/lib/assessment/executors/types";
import { ProviderHttp } from "@/lib/intel/providers/http";
import * as OA from "@/lib/assessment/private/order-api";
import * as FR from "@/lib/assessment/private/fraud";
import { ORDER_API_STARTER } from "@/lib/assessment/content/order-api-starter";
import { executeAttempt, setExecutorForTests, startCodeAttempt, submitCode } from "@/lib/assessment/service";
import { LocalRepo } from "@/lib/db/local";
import { ownerScoped } from "@/lib/db/scoped";
import type { Profile } from "@/lib/db/types";
import { DomainError } from "@/lib/obs/log";
import { submitAttempt } from "@/lib/services/attempts";

const AT = "2026-11-30T10:00:00.000Z";

// ------------------------------------------------------------------ grading engine
const RULES: GradingRules = {
  version: "t@1", pass_threshold: 70, rationale: "test",
  dimensions: [{ id: "a", label: "A", weight: 0.75, rationale: "" }, { id: "b", label: "B", weight: 0.25, rationale: "" }],
};
const meta = (id: string, dimension: string, points: number, competencies: string[], optional = false): CaseMeta =>
  ({ id, title: id, category: "functional", dimension, points, competencies, optional, checks: `${id} ok`, on_fail: `${id} failed` });
const pass = [{ variant: 1, verdict: "pass" as const }, { variant: 2, verdict: "pass" as const }];
const failOne = [{ variant: 1, verdict: "pass" as const }, { variant: 2, verdict: "fail" as const, failure: "wrong_output" as const }];

describe("grading engine", () => {
  it("a case passes only if every hidden variant passes", () => {
    expect(caseOutcome(meta("x", "a", 1, []), pass).status).toBe("pass");
    expect(caseOutcome(meta("x", "a", 1, []), failOne).status).toBe("fail");
    expect(caseOutcome(meta("x", "a", 1, []), []).status).toBe("fail"); // no runs is never a pass
  });
  it("weights dimensions, gives partial credit by points, rounds to 1 dp and is deterministic", () => {
    const cases = [caseOutcome(meta("a1", "a", 2, ["c1"]), pass), caseOutcome(meta("a2", "a", 1, ["c1"]), failOne), caseOutcome(meta("b1", "b", 1, ["c2"]), pass)];
    const g = grade({ assessment_id: "t", version: "1", suite_version: "s", dataset_version: "d", executor: "x", rules: RULES, cases, graded_at: AT });
    expect(g.dimensions.map((d) => [d.id, d.earned, d.possible])).toEqual([["a", 2, 3], ["b", 1, 1]]);
    expect(g.score).toBe(75); // 0.75 * 2/3 + 0.25 * 1 = 0.75
    expect(g.passed).toBe(true);
    expect(grade({ assessment_id: "t", version: "1", suite_version: "s", dataset_version: "d", executor: "x", rules: RULES, cases, graded_at: AT })).toEqual(g);
  });
  it("optional cases never lower the score; not attempting them leaves their competency unassessed", () => {
    const base = [caseOutcome(meta("a1", "a", 1, []), pass), caseOutcome(meta("b1", "b", 1, []), pass)];
    const skipped = caseOutcome(meta("opt", "a", 5, ["stretch"], true), [{ variant: 1, verdict: "fail", failure: "missing_feature" }]);
    const failed = caseOutcome(meta("opt", "a", 5, ["stretch"], true), failOne);
    const g0 = grade({ assessment_id: "t", version: "1", suite_version: "s", dataset_version: "d", executor: "x", rules: RULES, cases: base, graded_at: AT });
    const g1 = grade({ assessment_id: "t", version: "1", suite_version: "s", dataset_version: "d", executor: "x", rules: RULES, cases: [...base, skipped], graded_at: AT });
    const g2 = grade({ assessment_id: "t", version: "1", suite_version: "s", dataset_version: "d", executor: "x", rules: RULES, cases: [...base, failed], graded_at: AT });
    expect(skipped.status).toBe("skipped");
    expect(g1.score).toBe(g0.score);
    expect(g2.score).toBe(g0.score);
    expect(g1.competencies.find((c) => c.competency === "stretch")!.outcome).toBe("not_assessed");
    expect(g2.competencies.find((c) => c.competency === "stretch")!.outcome).toBe("failed");
  });
  it("a competency passes only if EVERY case tagged with it passes (a high score is not enough)", () => {
    const cases = [caseOutcome(meta("a1", "a", 9, ["sql"]), pass), caseOutcome(meta("a2", "a", 1, ["sql"]), failOne)];
    expect(competencyResults(cases)).toEqual([{ competency: "sql", outcome: "failed", cases: ["a1", "a2"] }]);
  });
  it("rule validation catches bad weights, unknown dimensions and empty dimensions", () => {
    const bad = validateRules({ ...RULES, dimensions: [{ ...RULES.dimensions[0], weight: 0.5 }, RULES.dimensions[1]] }, [meta("x", "zz", 1, [])]);
    expect(bad.join(" ")).toMatch(/sum to 0.75/);
    expect(bad.join(" ")).toMatch(/unknown dimension zz/);
    expect(bad.join(" ")).toMatch(/dimension a has no scored case/);
  });
  it("every published version has valid rules over its real case metadata", () => {
    expect(validateRules(ORDER_API_V1.grading, OA.ORDER_API_CASES)).toEqual([]);
    expect(validateRules(FRAUD_ML_V1.grading, FR.FRAUD_CASES)).toEqual([]);
    expect(ASSESSMENTS.every((v) => Math.abs(v.grading.dimensions.reduce((a, d) => a + d.weight, 0) - 1) < 1e-9)).toBe(true);
  });
});

describe("feedback and evidence adapter", () => {
  const cases = [caseOutcome(meta("a1", "a", 1, ["rest_api"]), pass), caseOutcome(meta("b1", "b", 1, ["api_security"]), [{ variant: 1, verdict: "fail", failure: "runtime_error" }])];
  const g = grade({ assessment_id: "be.order_api", version: "1.0.0", suite_version: "s@1", dataset_version: "d@1", executor: "judge0", rules: RULES, cases, graded_at: AT });

  it("feedback names what worked and what failed using only student-safe statements", () => {
    const f = buildFeedback(g);
    expect(f.worked).toEqual(["a1 ok"]);
    expect(f.failed[0].message).toMatch(/raised an error/);
    expect(f.failed[0].message).toMatch(/b1 failed/);
    expect(f.weak).toEqual(["api_security"]);
    expect(f.demonstrated).toEqual(["rest_api"]);
  });
  it("evidence: passed -> L2 with provenance, failed -> L0 failed, never derived from the percentage", () => {
    const rows = evidenceFromGrade(g, { attemptId: "att-1", sourceKind: "code" });
    expect(rows.map((r) => [r.competency, r.level, r.outcome])).toEqual([["api_security", 0, "failed"], ["rest_api", 2, "passed"]]);
    expect(rows[1].provenance).toMatchObject({ assessment_id: "be.order_api", assessment_version: "1.0.0", suite_version: "s@1", grading_version: "t@1", executor: "judge0", attempt_id: "att-1", cases: ["a1"] });
    expect(rows.every((r) => r.ai_verified === false && r.source_kind === "code")).toBe(true);
  });
});

// ------------------------------------------------------------------ Judge0 adapter
const LIM = { cpu_seconds: 2, wall_seconds: 5, memory_kb: 128000, output_kb: 64 };
const b64 = (s: string) => Buffer.from(s).toString("base64");

describe("Judge0 adapter", () => {
  it("maps statuses: pending, verdicts, and provider faults as infrastructure (never the student's)", () => {
    const n = (id: number, extra: Record<string, unknown> = {}) => normaliseJudge0("j", { status: { id, description: "d" }, token: "t", ...extra }, LIM);
    expect(n(1)).toBe("pending");
    expect(n(2)).toBe("pending");
    expect((n(3, { stdout: b64("hi") }) as ExecResult)).toMatchObject({ verdict: "ok", stdout: "hi" });
    expect((n(5) as ExecResult).verdict).toBe("time_limit");
    expect((n(6) as ExecResult).verdict).toBe("compile_error");
    expect((n(11, { stderr: b64("  File x\nSyntaxError: invalid syntax") }) as ExecResult).verdict).toBe("compile_error");
    expect((n(11, { stderr: b64("MemoryError") }) as ExecResult).verdict).toBe("memory_limit");
    expect((n(11, { stderr: b64("OSError: [Errno 27] File too large") }) as ExecResult).verdict).toBe("output_limit");
    expect((n(11, { stderr: b64("ValueError: x") }) as ExecResult).verdict).toBe("runtime_error");
    expect(() => n(13, { message: "boom" })).toThrow(InfrastructureFailure);
    expect(() => n(14)).toThrow(InfrastructureFailure);
    expect(() => n(99)).toThrow(InfrastructureFailure);
    try { n(13); } catch (e) { expect((e as InfrastructureFailure).retryable).toBe(true); }
    try { n(14); } catch (e) { expect((e as InfrastructureFailure).retryable).toBe(false); }
  });

  it("batches by 20, base64-encodes, sends credentials only in headers, never sends expected_output", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let issued = 0;
    const fake = vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      if (init.method === "POST") {
        const body = JSON.parse(String(init.body));
        return new Response(JSON.stringify(body.submissions.map(() => ({ token: `tok${issued++}` }))), { status: 201 });
      }
      const tokens = new URL(url).searchParams.get("tokens")!.split(",");
      return new Response(JSON.stringify({ submissions: tokens.map((t) => ({ token: t, status: { id: 3, description: "Accepted" }, stdout: b64(`out ${t}`), time: "0.05", memory: 9000 })) }), { status: 200 });
    });
    vi.stubGlobal("fetch", fake);
    try {
      const ex = new Judge0Executor({ ce: { baseUrl: "https://j0.example", authHeader: "X-Auth-Token", authToken: "SECRET-TOKEN" }, extra_ce: null },
        new ProviderHttp({ provider: "judge0", retries: 0, minIntervalMs: 0, fetchImpl: fake as unknown as typeof fetch }));
      const jobs: ExecJob[] = Array.from({ length: 25 }, (_, i) => ({ id: `j${i}`, language_id: 100, instance: "ce", source: `print(${i})`, stdin: "x", limits: LIM }));
      const r = await runToCompletion(ex, jobs, { sleep: async () => undefined });
      expect(r.done).toHaveLength(25);
      expect(r.done[0]).toMatchObject({ id: "j0", verdict: "ok", stdout: "out tok0", time_ms: 50 });
      const posts = calls.filter((c) => c.init.method === "POST");
      expect(posts.map((p) => JSON.parse(String(p.init.body)).submissions.length)).toEqual([20, 5]);
      const first = JSON.parse(String(posts[0].init.body)).submissions[0];
      expect(first.source_code).toBe(b64("print(0)"));
      expect(first).not.toHaveProperty("expected_output");
      expect(first).toMatchObject({ cpu_time_limit: 2, wall_time_limit: 5, memory_limit: 128000 });
      for (const c of calls) {
        expect(c.url).not.toContain("SECRET-TOKEN");
        expect((c.init.headers as Record<string, string>)["X-Auth-Token"]).toBe("SECRET-TOKEN");
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it("an outage is an InfrastructureFailure (retryable), never a student failure", async () => {
    const down = vi.fn(async () => new Response("bad gateway", { status: 502 }));
    vi.stubGlobal("fetch", down);
    try {
      const ex = new Judge0Executor({ ce: { baseUrl: "https://j0.example" }, extra_ce: null }, new ProviderHttp({ provider: "judge0", retries: 0, minIntervalMs: 0, fetchImpl: down as unknown as typeof fetch }));
      const err = await ex.submit([{ id: "a", language_id: 100, instance: "ce", source: "x", stdin: "", limits: LIM }]).catch((e) => e);
      expect(err).toBeInstanceOf(InfrastructureFailure);
      expect(err.retryable).toBe(true);
      const err2 = await ex.poll([{ id: "a", ref: "ce:tok" }], { a: LIM }).catch((e) => e);
      expect(err2).toBeInstanceOf(InfrastructureFailure);
    } finally { vi.unstubAllGlobals(); }
  });
});

// ------------------------------------------------------------------ fake executors
const MARK = "@@MERITLY_RESULT@@";
/** Executes Order API jobs with the TypeScript reference model: a "perfect student". `mutate` breaks it. */
class ModelExecutor implements Executor {
  readonly name = "fake-model";
  submitted = 0;
  constructor(private mutate?: (caseId: string, resps: { status: number; body: unknown }[]) => { status: number; body: unknown }[]) {}
  private jobs = new Map<string, ExecJob>();
  async submit(jobs: ExecJob[]): Promise<Ticket[]> {
    this.submitted += jobs.length;
    return jobs.map((j, i) => { const ref = `r${this.submitted}-${i}`; this.jobs.set(ref, j); return { id: j.id, ref }; });
  }
  async poll(tickets: Ticket[]) {
    return {
      done: tickets.map((t) => {
        const j = this.jobs.get(t.ref)!;
        const { sessions } = JSON.parse(j.stdin) as { sessions: { case: string; catalog: Record<string, { price: number; stock: number }>; requests: never[] }[] };
        const lines = sessions.map((s) => { const m = new OA.OrderModel(s.catalog); let r = s.requests.map((q) => m.handle(q)); if (this.mutate) r = this.mutate(s.case, r); return MARK + JSON.stringify({ case: s.case, responses: r }); });
        return { id: j.id, verdict: "ok" as const, stdout: lines.join("\n"), stderr: "", compile_output: "", exit_code: 0, time_ms: 30, memory_kb: 9000, provider_ref: t.ref, provider_status: "Accepted" };
      }),
      pending: [],
    };
  }
}

describe("Order API hidden suite", () => {
  it("sessions are deterministic per seed and differ across seeds", () => {
    expect(OA.sessionsFor(11)).toEqual(OA.sessionsFor(11));
    expect(JSON.stringify(OA.sessionsFor(11))).not.toBe(JSON.stringify(OA.sessionsFor(29)));
  });
  it("the sandbox input contains requests only: no expected responses", () => {
    const jobs = OA.buildJobs("class OrderService: pass", [11, 29], ORDER_API_V1.limits);
    expect(jobs).toHaveLength(2);
    const expected = JSON.stringify(OA.expectedFor(OA.sessionsFor(11)));
    expect(expected).toContain("insufficient_stock");
    for (const j of jobs) {
      expect(j.stdin).not.toContain("insufficient_stock");
      expect(j.stdin).not.toContain("idempotency_key_reused");
      expect(j.stdin).not.toContain("\"status\":");
    }
  });
  it("a contract-perfect service scores 100; each defect fails its own case", async () => {
    const seeds = [11, 29];
    const run = async (ex: Executor) => { const r = await runToCompletion(ex, OA.buildJobs("x", seeds, ORDER_API_V1.limits), { sleep: async () => undefined }); return OA.gradeOrderApi(seeds, r.done, ex.name, AT); };
    const perfect = await run(new ModelExecutor());
    expect(perfect.score).toBe(100);
    expect(perfect.cases.every((c) => c.status === "pass")).toBe(true);
    // ignores auth on the auth case only
    const broken = await run(new ModelExecutor((c, r) => (c === "auth_required" ? r.map(() => ({ status: 200, body: {} })) : r)));
    expect(broken.cases.filter((c) => c.status === "fail").map((c) => c.id)).toEqual(["auth_required"]);
    expect(broken.competencies.find((c) => c.competency === "api_security")!.outcome).toBe("failed");
    // a crash is classified as the student's runtime error
    const crash = await run(new ModelExecutor((c, r) => (c === "ownership" ? r.map(() => ({ status: 500, body: { harness_exception: "KeyError" } })) : r)));
    expect(crash.cases.find((c) => c.id === "ownership")!.failure).toBe("runtime_error");
  });
  it("forged result lines printed by student code invalidate the variant instead of passing it", () => {
    const seeds = [11];
    const sessions = OA.sessionsFor(11);
    const exp = OA.expectedFor(sessions);
    const lines = sessions.map((s) => MARK + JSON.stringify({ case: s.case, responses: exp[s.case] }));
    const forged = [lines[0], ...lines].join("\n"); // one case printed twice
    const g = OA.gradeOrderApi(seeds, [{ id: "variant:0", verdict: "ok", stdout: forged, stderr: "", compile_output: "", exit_code: 0, time_ms: 1, memory_kb: 1, provider_ref: null, provider_status: null }], "x", AT);
    expect(g.cases.every((c) => c.status === "fail" && c.failure === "invalid_output")).toBe(true);
  });
});

/** Fraud "models" that read the scoring CSV from stdin, as a student script would. */
function fraudExecutor(model: (row: Record<string, string>) => number, opts: { flagShare?: number; jitter?: boolean; drop?: boolean } = {}): Executor {
  const store = new Map<string, ExecJob>();
  return {
    name: "fake-ml",
    async submit(jobs) { return jobs.map((j) => { store.set(j.id, j); return { id: j.id, ref: j.id }; }); },
    async poll(tickets) {
      return {
        pending: [],
        done: tickets.map((t) => {
          const j = store.get(t.ref)!;
          const [, scoring] = j.stdin.split("###SCORE###\n");
          const [head, ...body] = scoring.trim().split("\n");
          const cols = head.split(",");
          const rows = body.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i], v])));
          let scores = rows.map((r) => model(r) + (opts.jitter ? Math.random() * 1e-6 : 0));
          scores = scores.map((s) => Math.min(1, Math.max(0, s)));
          const cut = [...scores].sort((a, b) => b - a)[Math.floor(scores.length * (opts.flagShare ?? 0.08))];
          const out = rows.map((r, i) => `${r.order_id},${scores[i].toFixed(6)},${opts.flagShare === 0 ? 0 : scores[i] > cut ? 1 : 0}`);
          if (opts.drop) out.pop();
          return { id: j.id, verdict: "ok" as const, stdout: ["order_id,fraud_score,is_fraud", ...out].join("\n"), stderr: "", compile_output: "", exit_code: 0, time_ms: 10, memory_kb: 1, provider_ref: null, provider_status: null };
        }),
      };
    },
  };
}
const honest = (r: Record<string, string>) => {
  const num = (k: string) => (r[k] === "" ? null : Number(r[k]));
  const amt = num("amount_inr"), age = num("account_age_days");
  const logit = -4.9 + 2.6 * (age !== null && age < 30 ? 1 : 0) + 1.8 * Number(r.device_change) + 1.1 * Number(r.night_order) + 1.3 * (r.payment_method === "cod" ? 1 : 0)
    + 0.7 * (r.payment_method === "wallet" ? 1 : 0) + (amt ? (1.4 * (Math.log(amt) - 7)) / 0.6 : 0) + 0.9 * (Number(r.orders_last_30d) >= 8 ? 1 : 0) - 0.4 * (r.city_tier === "1" ? 1 : 0);
  return 1 / (1 + Math.exp(-logit));
};

describe("fraud ML hidden suite", () => {
  const seeds = [11, 29];
  const run = async (ex: Executor) => { const r = await runToCompletion(ex, FR.buildJobs("x", seeds, FRAUD_ML_V1.limits), { sleep: async () => undefined }); return FR.gradeFraud(seeds, r.done, ex.name, AT); };

  it("hidden labels never reach the sandbox; the leak column is blank or noise at scoring time", () => {
    for (const j of FR.buildJobs("x", seeds, FRAUD_ML_V1.limits)) {
      const [train, scoring] = j.stdin.split("###SCORE###\n");
      expect(train.split("\n")[0]).toContain("is_fraud"); // training labels are part of the task
      expect(scoring.split("\n")[0]).not.toContain("is_fraud");
      expect(scoring.split("\n")[0].split(",")).toHaveLength(10);
    }
  });
  it("a sound, non-leaky, seeded model passes every case", async () => {
    const { grade: g, raw } = await run(fraudExecutor(honest));
    expect(g.cases.filter((c) => c.status !== "pass").map((c) => c.id)).toEqual([]);
    expect((raw.V0 as { recall: number }).recall).toBeGreaterThanOrEqual(FR.THRESHOLDS.recall);
  });
  it("using the post-order chargeback column is detected as leakage", async () => {
    const leaky = (r: Record<string, string>) => (r.chargeback_filed === "1" ? 0.99 : honest(r) * 0.9);
    const { grade: g } = await run(fraudExecutor(leaky));
    expect(g.cases.find((c) => c.id === "no_target_leakage")!.status).toBe("fail");
    expect(g.competencies.find((c) => c.competency === "ml.feature_engineering")!.outcome).toBe("failed");
  });
  it("flagging nothing (~95% accurate) fails the fraud-class cases", async () => {
    const { grade: g } = await run(fraudExecutor(honest, { flagShare: 0 }));
    const failed = g.cases.filter((c) => c.status === "fail").map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(["minority_detection", "beats_trivial_baseline"]));
    expect(g.passed).toBe(false);
  });
  it("unseeded randomness fails reproducibility (and leakage cannot be ruled out)", async () => {
    const { grade: g } = await run(fraudExecutor(honest, { jitter: true }));
    expect(g.cases.find((c) => c.id === "reproducible")!.status).toBe("fail");
    expect(g.cases.find((c) => c.id === "no_target_leakage")!.feedback).toMatch(/could not be ruled out/);
  });
  it("a missing prediction row is a contract failure", async () => {
    const { grade: g } = await run(fraudExecutor(honest, { drop: true }));
    expect(g.cases.find((c) => c.id === "output_contract")!.failure).toBe("invalid_output");
  });
});

// ------------------------------------------------------------------ lifecycle (local store + injected executor)
const A = "00000000-0000-4000-8000-0000000000aa";
const profile = (id: string): Profile => ({ id, handle: "alice", display_name: null, education: null, year: null, interests: [], claimed_skills: [], hours_per_week: 8, target_weeks: null, target_role: "backend_dev", passport_public: false, is_demo: false, created_at: AT });

describe("code attempt lifecycle", () => {
  let local: LocalRepo;
  beforeEach(async () => {
    process.env.LOCAL_DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "meritly-assess-"));
    local = new LocalRepo();
    await local.upsertProfile(profile(A));
  });
  afterEach(() => setExecutorForTests(null));
  const asA = () => ownerScoped(local, A, false);

  it("refuses honestly when no executor is configured (nothing queued, attempt unchanged)", async () => {
    setExecutorForTests(null);
    const { attempt } = await startCodeAttempt(asA(), A, "be.order_api");
    const prev = process.env.MERITLY_ALLOW_LOCAL_EXECUTOR;
    delete process.env.MERITLY_ALLOW_LOCAL_EXECUTOR;
    try {
      await expect(submitCode(asA(), local, A, attempt.id, "x")).rejects.toMatchObject({ code: "execution_unavailable" });
      expect((await local.getAttempt(attempt.id))!.status).toBe("issued");
    } finally { if (prev !== undefined) process.env.MERITLY_ALLOW_LOCAL_EXECUTOR = prev; }
  });

  it("pins the version, queues, executes, grades once and records evidence with provenance", async () => {
    const ex = new ModelExecutor();
    setExecutorForTests(ex);
    const { attempt } = await startCodeAttempt(asA(), A, "be.order_api");
    expect(attempt).toMatchObject({ assessment_id: "be.order_api", assessment_version: "1.0.0", suite_version: ORDER_API_V1.suite_version, grading_version: ORDER_API_V1.grading.version, kind: "code" });
    const v1 = await submitCode(asA(), local, A, attempt.id, "class OrderService: ...");
    expect(v1.status).toBe("queued");
    const v2 = await submitCode(asA(), local, A, attempt.id, "different code");
    expect(v2.status).toBe("queued"); // duplicate submit is a no-op
    expect((await local.getAttempt(attempt.id))!.answer).toBe("class OrderService: ...");
    expect(await executeAttempt(local, attempt.id, { sleep: async () => undefined })).toBe("graded");
    expect(await executeAttempt(local, attempt.id)).toBe("skipped"); // idempotent
    expect(ex.submitted).toBe(2); // executed once (2 variants)
    const a = (await local.getAttempt(attempt.id))!;
    const sub = (await local.getSubmission(a.submission_id!))!;
    const g = sub.grading as { kind: string; assessment: { score: number; cases: unknown[] } };
    expect(g.kind).toBe("code");
    expect(g.assessment.score).toBe(100);
    expect(JSON.stringify(sub.grading)).not.toContain(MARK); // no raw output in the student copy
    const ev = (await local.listEvidence(A)).filter((e) => e.source_submission === sub.id);
    expect(ev.map((e) => e.competency).sort()).toEqual(["api_security", "python", "rest_api", "system_design"]);
    expect(ev.every((e) => e.level === 2 && e.source_kind === "code")).toBe(true);
    const results = await local.listAssessmentResults(A);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ assessment_id: "be.order_api", assessment_version: "1.0.0", score: 100 });
  });

  it("a provider outage is retried, then marks grading_failed (not a student failure); resubmitting reruns the SAME code", async () => {
    let fail = true;
    const inner = new ModelExecutor();
    const flaky: Executor = {
      name: "flaky",
      submit: async (jobs) => { if (fail) throw new InfrastructureFailure("provider_unavailable", "HTTP 502"); return inner.submit(jobs); },
      poll: (t) => inner.poll(t),
    };
    setExecutorForTests(flaky);
    const { attempt } = await startCodeAttempt(asA(), A, "be.order_api");
    await submitCode(asA(), local, A, attempt.id, "my code");
    await expect(executeAttempt(local, attempt.id)).rejects.toBeInstanceOf(InfrastructureFailure); // retryable -> job retries
    await local.markGradingFailed(attempt.id, "execution retries exhausted", AT); // what the job handler does when retries run out
    expect((await local.listSubmissions(A))).toHaveLength(0);
    expect((await local.listEvidence(A)).filter((e) => e.source_kind === "code")).toHaveLength(0);
    fail = false;
    const v = await submitCode(asA(), local, A, attempt.id, "IGNORED: different code");
    expect(v.status).toBe("queued");
    expect(await executeAttempt(local, attempt.id, { sleep: async () => undefined })).toBe("graded");
    expect((await local.getAttempt(attempt.id))!.answer).toBe("my code");
  });

  it("results not ready within the poll budget -> pending, tickets persisted, no re-execution on the next step", async () => {
    let ready = false;
    const inner = new ModelExecutor();
    const slow: Executor = { name: "slow", submit: (j) => inner.submit(j), poll: async (t) => (ready ? inner.poll(t) : { done: [], pending: t }) };
    setExecutorForTests(slow);
    const { attempt } = await startCodeAttempt(asA(), A, "be.order_api");
    await submitCode(asA(), local, A, attempt.id, "code");
    expect(await executeAttempt(local, attempt.id, { pollBudgetMs: 0 })).toBe("pending");
    const st = (await local.getAttempt(attempt.id))!.execution_state as { tickets: Ticket[] };
    expect(st.tickets).toHaveLength(2);
    ready = true;
    expect(await executeAttempt(local, attempt.id, { sleep: async () => undefined })).toBe("graded");
    expect(inner.submitted).toBe(2);
  });

  it("rejects other users, oversized code, and code attempts on the SQL endpoint path", async () => {
    setExecutorForTests(new ModelExecutor());
    const { attempt } = await startCodeAttempt(asA(), A, "be.order_api");
    await expect(submitCode(asA(), local, "00000000-0000-4000-8000-0000000000bb", attempt.id, "x")).rejects.toBeInstanceOf(DomainError);
    await expect(submitCode(asA(), local, A, attempt.id, "x".repeat(70_000))).rejects.toMatchObject({ code: "code_too_large" });
    await expect(submitAttempt(asA(), local, A, attempt.id, "select 1")).rejects.toMatchObject({ code: "attempt_not_found" });
  });
});

// ------------------------------------------------------------------ optional: real Python, local executor
const hasPython = spawnSync(process.env.PYTHON || "python", ["--version"]).status === 0;
describe.skipIf(!hasPython)("local executor with real Python (development only)", () => {
  beforeEach(() => { process.env.MERITLY_ALLOW_LOCAL_EXECUTOR = "1"; });
  afterEach(() => { delete process.env.MERITLY_ALLOW_LOCAL_EXECUTOR; });
  it("classifies syntax errors, crashes, timeouts and output floods", async () => {
    const { LocalPythonExecutor } = await import("@/lib/assessment/executors/local");
    const ex = new LocalPythonExecutor();
    const lim = { cpu_seconds: 2, wall_seconds: 2, memory_kb: 0, output_kb: 4 };
    const jobs: ExecJob[] = [["ok", "print(input())"], ["syntax", "def f(:"], ["crash", "raise ValueError()"], ["tle", "while True: pass"], ["flood", "while True: print('x'*1000)"]]
      .map(([id, source]) => ({ id, source, stdin: "hi\n", language_id: 100, instance: "ce", limits: lim }));
    const { done } = await runToCompletion(ex, jobs, { firstPollMs: 0 });
    const v = Object.fromEntries(done.map((d) => [d.id, d.verdict]));
    expect(v).toEqual({ ok: "ok", syntax: "compile_error", crash: "runtime_error", tle: "time_limit", flood: "output_limit" });
  }, 30_000);
  it("the defective starter fails real hidden cases; the replay harness works end to end", async () => {
    const { LocalPythonExecutor } = await import("@/lib/assessment/executors/local");
    const seeds = [11, 29];
    const { done } = await runToCompletion(new LocalPythonExecutor(), OA.buildJobs(ORDER_API_STARTER, seeds, ORDER_API_V1.limits), { firstPollMs: 0 });
    const g = OA.gradeOrderApi(seeds, done, "local-python", AT);
    const failed = g.cases.filter((c) => c.status === "fail").map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(["auth_required", "ownership", "idempotent_retry", "no_partial_reservation", "illegal_transitions", "cancel_restocks"]));
    expect(g.passed).toBe(false);
  }, 60_000);
});
