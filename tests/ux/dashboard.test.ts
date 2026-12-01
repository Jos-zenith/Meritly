/**
 * Home dashboard view-model: distinguishes no activity, completed work, accepted evidence, not yet
 * demonstrated, insufficient evidence (pending review), viva states and roadmap progress, using only
 * evidence-engine outputs. Nothing is invented: an empty ledger gives no levels and no progress.
 */
import { describe, expect, it } from "vitest";
import type { EvidenceRow } from "@/lib/engine/types";
import { evaluateCompetency, type EvalContext } from "@/lib/evidence/evaluate";
import { evaluatePathway } from "@/lib/evidence/pathway";
import { buildClaims } from "@/lib/evidence/passport";
import { dashboardModel, type SubmissionLite, type VivaLite } from "@/lib/ux/dashboard";

const NOW = new Date("2026-12-01T10:00:00Z");
const SUBS = new Map<string, string>();
let n = 0;
const row = (competency: string, o: { outcome?: EvidenceRow["outcome"]; kind?: EvidenceRow["source_kind"]; sub: string; task: string; level?: number }): EvidenceRow => {
  SUBS.set(o.sub, o.task);
  const outcome = o.outcome ?? "passed";
  return { id: `e${++n}`, user_id: "u", competency, level: (o.level ?? (outcome === "passed" ? 2 : 0)) as EvidenceRow["level"], outcome, ai_verified: false, source_submission: o.sub, source_kind: o.kind ?? "sql", reason: outcome === "passed" ? "Passed" : "Failed hidden test(s) among: t2_fanout", confidence: o.kind === "writing" ? "medium" : "high", assessed_at: "2026-11-20T00:00:00Z" };
};
const ctx: EvalContext = { now: NOW, submissionAssessment: (id) => (id ? SUBS.get(id) ?? null : null) };

function model(ledger: EvidenceRow[], submissions: SubmissionLite[], vivas: VivaLite[] = [], roadmap: Parameters<typeof dashboardModel>[0]["roadmap"] = null) {
  const readiness = evaluatePathway({ pathway: "data_analyst", ledger, events: [], ctx });
  const ids = [...new Set(ledger.map((r) => r.competency))];
  const evaluations = ids.map((c) => evaluateCompetency(c, ledger, [], ctx));
  return dashboardModel({ readiness, claims: buildClaims("u", evaluations), evaluations, submissions, vivas, roadmap, passport: { public: false, handle: "asha" }, titleOf: (t) => t.toUpperCase() });
}

describe("Home dashboard view-model", () => {
  it("no activity: says so plainly, shows no levels, no fabricated progress", () => {
    const d = model([], []);
    expect(d.activity).toBe("no_activity");
    expect(d.intro).toMatch(/holds no evidence/);
    expect(d.intro).toMatch(/says nothing about what you can or can't do/);
    expect(d.recent).toEqual([]);
    expect(d.demonstrated).toEqual([]);
    expect(d.viva.state).toBe("none");
    expect(d.passport.text).toMatch(/0 verified claims/);
    expect(d.gaps.length).toBeGreaterThan(0);
    expect(d.gaps.every((g) => g.now === 0)).toBe(true);
  });

  it("completed T1: recent activity with its result, L1 demonstrated (foundation cap), a viva becomes available", () => {
    const subs: SubmissionLite[] = [{ id: "s1", task_id: "t1_clean", kind: "sql", created_at: "2026-11-20T00:00:00Z", grading: { kind: "sql", passed: 5, total: 5 } }];
    const d = model([row("data_cleaning.dedup", { sub: "s1", task: "t1_clean" })], subs);
    expect(d.activity).toBe("active");
    expect(d.recent[0]).toMatchObject({ title: "T1_CLEAN", outcome: "5/5 hidden tests passed", tone: "teal", href: "/results/s1" });
    expect(d.demonstrated[0]).toMatchObject({ level: 1, level_name: "Foundational demonstration" });
    expect(d.viva).toMatchObject({ state: "available", href: "/viva/s1" });
  });

  it("distinguishes attempted-not-yet-demonstrated from insufficient evidence awaiting review", () => {
    const subs: SubmissionLite[] = [{ id: "s2", task_id: "t2_revenue", kind: "sql", created_at: "2026-11-21T00:00:00Z", grading: { kind: "sql", passed: 3, total: 7 } }, { id: "s3", task_id: "t3_explain", kind: "writing", created_at: "2026-11-22T00:00:00Z", grading: { kind: "writing", status: "graded" } }];
    const d = model([row("sql.aggregation_grain", { sub: "s2", task: "t2_revenue", outcome: "failed" }), row("communication.stakeholder", { sub: "s3", task: "t3_explain", kind: "writing" })], subs);
    expect(d.not_yet).toEqual(["Aggregation grain (no fan-out)"]);
    expect(d.pending_review).toEqual(["Explaining results to stakeholders"]);
    expect(d.recent.find((x) => x.id === "s3")).toMatchObject({ outcome: "AI-scored; counts after review", tone: "purple" });
    expect(d.gaps[0].competency).toBe("sql.aggregation_grain");
  });

  it("viva in progress beats everything else and links back to the same session", () => {
    const d = model([], [{ id: "s1", task_id: "t1_clean", kind: "sql", created_at: "2026-11-20T00:00:00Z", grading: { kind: "sql", passed: 5, total: 5 } }], [{ id: "v1", submission_id: "s1", turns: [{ answer: "x" }, { answer: null }], result: null, created_at: "2026-11-21T00:00:00Z" }]);
    expect(d.viva).toMatchObject({ state: "in_progress", href: "/viva/s1?v=v1" });
    expect(d.viva.text).toMatch(/1 answer given/);
  });

  it("a passed viva is described as pending review, never as an awarded L3", () => {
    const d = model([], [], [{ id: "v2", submission_id: "s1", turns: [], result: { passed: true }, created_at: "2026-11-21T00:00:00Z" }]);
    expect(d.viva.text).toMatch(/once a reviewer accepts it/);
  });

  it("roadmap: next two OPEN items; done count comes from evidence status, not activity", () => {
    const items = [
      { id: "a", title: "A", href: null, status: "done" as const, kind: "evidence", week: 1 },
      { id: "b", title: "B", href: "/assess/t2_revenue", status: "todo" as const, kind: "evidence", week: 1 },
      { id: "c", title: "C", href: null, status: "in_progress" as const, kind: "learn", week: 2 },
      { id: "d", title: "D", href: null, status: "todo" as const, kind: "learn", week: 3 },
    ];
    const d = model([], [], [], items);
    expect(d.roadmap).toMatchObject({ done: 1, total: 4 });
    expect(d.roadmap!.next.map((x) => x.id)).toEqual(["b", "c"]);
  });
});
