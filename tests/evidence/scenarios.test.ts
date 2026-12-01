/**
 * Evidence engine scenarios A-J (Persona 06 brief §14) plus the cross-cutting rules: critical gates,
 * AI evidence provisional until reviewed, caps, roadmap integration, model validity, and the
 * repository guarantees (duplicate events, owner cannot change evidence status).
 * For every scenario: evidence state, competency state, proficiency, confidence, gap, readiness,
 * explanation and passport impact are asserted where they apply.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EvidenceRow } from "@/lib/engine/types";
import { evaluateCompetency, type EvalContext } from "@/lib/evidence/evaluate";
import type { EvidenceEvent } from "@/lib/evidence/lifecycle";
import { classify } from "@/lib/evidence/lifecycle";
import { capFor, PROFICIENCY, validateEvidenceModel } from "@/lib/evidence/model";
import { evaluatePathway } from "@/lib/evidence/pathway";
import { buildClaims, withdrawn } from "@/lib/evidence/passport";
import { schedule, itemStatus } from "@/lib/engine/roadmap";
import { legacyState } from "@/lib/evidence/service";
import { LocalRepo } from "@/lib/db/local";
import { ownerScoped } from "@/lib/db/scoped";
import type { Profile } from "@/lib/db/types";

const NOW = new Date("2026-11-30T12:00:00Z");
let seq = 0;
const SUBS = new Map<string, string>();
function row(competency: string, o: { level?: number; outcome?: EvidenceRow["outcome"]; kind?: EvidenceRow["source_kind"]; sub?: string; task?: string; at?: string; conf?: EvidenceRow["confidence"]; prov?: Record<string, unknown> }): EvidenceRow {
  const sub = o.sub ?? `sub-${++seq}`;
  if (o.task) SUBS.set(sub, o.task);
  const outcome = o.outcome ?? "passed";
  return { id: `ev-${++seq}`, user_id: "u", competency, level: (o.level ?? (outcome === "passed" ? 2 : 0)) as EvidenceRow["level"], outcome, ai_verified: false, source_submission: sub, source_kind: o.kind ?? "sql", reason: outcome === "passed" ? "Passed all hidden tests tagged with it: x" : "Failed hidden test(s) among: t2_fanout", confidence: o.conf ?? "high", assessed_at: o.at ?? "2026-11-01T00:00:00Z", provenance: o.prov ?? null };
}
const ctx: EvalContext = { now: NOW, submissionAssessment: (id) => (id ? SUBS.get(id) ?? null : null) };
const ev = (c: string, ledger: EvidenceRow[], events: EvidenceEvent[] = []) => evaluateCompetency(c, ledger, events, ctx);
const da = (ledger: EvidenceRow[], events: EvidenceEvent[] = []) => evaluatePathway({ pathway: "data_analyst", ledger, events, ctx });
const event = (r: EvidenceRow, e: EvidenceEvent["event"], actor = "reviewer:asha", reason = "checked"): EvidenceEvent => ({ id: `e-${++seq}`, evidence_id: r.id, user_id: "u", event: e, reason, actor, rule_version: "evidence@1", superseded_by: null, created_at: "2026-11-29T00:00:00Z" });

const CRIT = ["sql.joins", "sql.aggregation_grain", "sql.null_handling", "business_logic.filters", "data_cleaning.dedup"];
/** All T2 competencies passed on one submission (one complete T2 pass). */
const t2Pass = (sub: string, at = "2026-11-01T00:00:00Z") => [...CRIT, "sql.aggregation"].map((c) => row(c, { sub, task: "t2_revenue", at }));

describe("model integrity", () => {
  it("proficiency model, caps and pathway requirements are valid against the canonical model and the assessment registry", () => {
    expect(validateEvidenceModel()).toEqual([]);
  });
  it("caps follow difficulty and coverage: foundation <= L1, narrow slices of broad competencies <= L1, untested = 0", () => {
    expect(capFor("t1_clean", "data_cleaning.dedup")).toBe(1);
    expect(capFor("t2_revenue", "data_cleaning.dedup")).toBe(2);
    expect(capFor("be.order_api", "rest_api")).toBe(2);
    expect(capFor("be.order_api", "system_design")).toBe(1);
    expect(capFor("ml.fraud_imbalanced", "python")).toBe(1);
    expect(capFor("be.order_api", "sql.joins")).toBe(0);
  });
});

describe("Scenario A: strong performance", () => {
  it("two independent T2 passes: L2 with high confidence; readiness 'meets'; claims verified by hidden tests", () => {
    const ledger = [...t2Pass("a1"), ...t2Pass("a2", "2026-11-10T00:00:00Z"), row("data_validation", { sub: "a3", task: "t1_clean", level: 2 })];
    const e = ev("sql.joins", ledger);
    expect(e).toMatchObject({ status: "demonstrated", level: 2, confidence: "high" });
    expect(e.why).toMatch(/passed every hidden check/);
    expect(e.why_not_higher).toMatch(/L3 needs a passed and reviewed viva/);
    const p = da(ledger);
    expect(p.state).toBe("meets");
    expect(p.counts.critical).toMatchObject({ met: 5, in_scope: 5 });
    expect(p.explanation.join(" ")).toMatch(/5 of 5 critical/);
    expect(p.claim).toMatch(/not a prediction of hiring/);
    const claims = buildClaims("u", [e]);
    expect(claims[0]).toMatchObject({ level: 2, verification: "hidden_tests", confidence: "high" });
    expect(claims[0].evidence.every((x) => x.method.startsWith("Hidden tests"))).toBe(true);
  });
});

describe("Scenario B: high score, low difficulty", () => {
  it("a foundation assessment (T1) evidences at most L1, with the reason and the path to L2", () => {
    const ledger = [row("data_cleaning.dedup", { task: "t1_clean", level: 2 })];
    const e = ev("data_cleaning.dedup", ledger);
    expect(e).toMatchObject({ level: 1, status: "demonstrated", confidence: "medium" });
    expect(e.why).toMatch(/foundation-difficulty assessments evidence at most L1/);
    expect(e.why_not_higher).toMatch(/da\.quickkart\.revenue/);
    const p = da(ledger);
    expect(p.requirements.find((r) => r.requirement.competency === "data_cleaning.dedup")!.gap).toBe("below_target");
    expect(p.state).toBe("building_foundations");
  });
  it("narrow coverage caps broad competencies: the Order API shows python at L1, never L2", () => {
    const e = ev("python", [row("python", { task: "be.order_api", level: 2 })]);
    expect(e.level).toBe(1);
  });
});

describe("Scenario C: repeated weak performance", () => {
  it("three failed attempts: not yet demonstrated (not 'unable'), attempted gap, high priority, readiness not met", () => {
    const ledger = [1, 2, 3].map((i) => row("sql.aggregation_grain", { outcome: "failed", task: "t2_revenue", at: `2026-11-0${i}T00:00:00Z` }));
    const e = ev("sql.aggregation_grain", ledger);
    expect(e).toMatchObject({ status: "not_yet_demonstrated", level: 0, attempts: 3, confidence: null });
    expect(e.why).toMatch(/different from unable/);
    const p = da(ledger);
    const r = p.requirements.find((x) => x.requirement.competency === "sql.aggregation_grain")!;
    expect(r.gap).toBe("attempted_not_demonstrated");
    expect(r.priority_rank).toBe(1);
    expect(r.priority_reasons.join(" ")).toMatch(/already worked on it/);
    expect(r.action.completion_criteria).toMatch(/learning activity alone does not change your level/);
    expect(p.state).not.toBe("meets");
  });
});

describe("Scenario D: contradictory evidence", () => {
  const pass = row("sql.joins", { task: "t2_revenue", at: "2026-10-01T00:00:00Z" });
  const fail1 = row("sql.joins", { outcome: "failed", task: "t2_revenue", at: "2026-10-15T00:00:00Z" });
  const fail2 = row("sql.joins", { outcome: "failed", task: "t2_revenue", at: "2026-11-01T00:00:00Z" });
  it("one later failure on a comparable assessment keeps the level, lowers confidence and exposes the conflict", () => {
    const e = ev("sql.joins", [pass, fail1]);
    expect(e).toMatchObject({ level: 2, confidence: "low", status: "demonstrated" });
    expect(e.conflicting).toHaveLength(1);
    const p = da([pass, fail1]);
    expect(p.requirements.find((r) => r.requirement.competency === "sql.joins")!.gap).toBe("insufficient_confidence");
  });
  it("two later failures: the level is not currently supported (needs reassessment), history kept", () => {
    const e = ev("sql.joins", [pass, fail1, fail2]);
    expect(e).toMatchObject({ status: "needs_reassessment", level: 0, historical_level: 2 });
    expect(e.why).toMatch(/2 later attempts/);
    expect(buildClaims("u", [e])).toHaveLength(0);
  });
  it("earlier failures followed by a pass are progress, not conflict", () => {
    const e = ev("sql.joins", [row("sql.joins", { outcome: "failed", task: "t2_revenue", at: "2026-09-01T00:00:00Z" }), pass]);
    expect(e).toMatchObject({ level: 2, confidence: "medium", conflicting: [] });
  });
  it("a later failure on an EASIER assessment does not contradict an L2 from a harder one", () => {
    const e = ev("data_cleaning.dedup", [row("data_cleaning.dedup", { task: "t2_revenue", at: "2026-10-01T00:00:00Z" }), row("data_cleaning.dedup", { outcome: "failed", task: "t1_clean", at: "2026-11-01T00:00:00Z" })]);
    expect(e.conflicting).toHaveLength(0);
    expect(e.confidence).toBe("medium");
  });
});

describe("Scenario E: missing evidence", () => {
  it("self-claims and learning activity are not evidence: not assessed, readiness 'not_assessed', no claims", () => {
    const claim: EvidenceRow = { ...row("sql.joins", { kind: "claim", outcome: "claimed", level: 0 }), source_submission: null };
    const e = ev("sql.joins", [claim]);
    expect(e.status).toBe("not_assessed");
    expect(e.why).toMatch(/not evidence of inability/);
    expect(classify(claim, []).status).toBe("context");
    const p = da([claim]);
    expect(p.state).toBe("not_assessed");
    expect(p.explanation.join(" ")).toMatch(/nothing here says what you cannot do/);
    expect(buildClaims("u", [e])).toEqual([]);
  });
});

describe("Scenario F: multiple competencies from one assessment", () => {
  it("one Order API pass evidences only what it tests, at the level each check supports", () => {
    const sub = "f1";
    const ledger = ["rest_api", "api_security", "system_design", "python"].map((c) => row(c, { sub, task: "be.order_api" }));
    expect([ev("rest_api", ledger).level, ev("api_security", ledger).level, ev("system_design", ledger).level, ev("python", ledger).level]).toEqual([2, 2, 1, 1]);
    const foreign = row("sql.joins", { sub, task: "be.order_api" });
    expect(ev("sql.joins", [foreign])).toMatchObject({ level: 0, status: "insufficient_evidence" });
    expect(ev("sql.joins", [foreign]).why).toMatch(/does not evidence this competency/);
  });
});

describe("Scenario G: expired or obsolete assessment", () => {
  afterEach(() => { PROFICIENCY.obsolete_versions = []; });
  it("evidence from an obsolete assessment version stops supporting the level and asks for reassessment", () => {
    const r = row("sql.joins", { task: "t2_revenue", prov: { assessment_id: "da.quickkart.revenue", assessment_version: "1.0.0" } });
    expect(ev("sql.joins", [r]).level).toBe(2);
    PROFICIENCY.obsolete_versions = [{ version: "da.quickkart.revenue@1.0.0", reason: "a later audit found the suite accepted a fan-out bug" }];
    const e = ev("sql.joins", [r]);
    expect(e).toMatchObject({ level: 0, status: "needs_reassessment" });
    expect(e.excluded[0].status).toBe("obsolete");
    expect(da([r]).requirements.find((x) => x.requirement.competency === "sql.joins")!.gap).toBe("needs_reassessment");
  });
  it("age alone never removes a level: past the class's reassessment age the level stays and confidence drops", () => {
    const old = row("sql.joins", { task: "t2_revenue", at: "2022-06-01T00:00:00Z" });
    const e = ev("sql.joins", [old]);
    expect(e).toMatchObject({ level: 2, reassessment_suggested: true, confidence: "low" });
    expect(ev("sql.joins", [row("sql.joins", { task: "t2_revenue", at: "2026-01-01T00:00:00Z" })]).reassessment_suggested).toBe(false);
  });
});

describe("Scenario H: different pathways", () => {
  it("the same evidence gives different, pathway-specific readiness", () => {
    const ledger = [...t2Pass("h1"), ...t2Pass("h2", "2026-11-10T00:00:00Z"), row("data_validation", { task: "t1_clean" }), ...["rest_api", "api_security", "system_design", "python"].map((c) => row(c, { sub: "h3", task: "be.order_api" }))];
    const run = (p: string) => evaluatePathway({ pathway: p, ledger, events: [], ctx });
    expect(run("data_analyst").state).toBe("meets");
    expect(run("backend_dev").state).toBe("meets");
    expect(run("backend_dev").out_of_scope).toEqual(expect.arrayContaining(["databases", "testing"]));
    // python is ONE canonical competency: Order API evidence counts towards the ML pathway's python
    // requirement too (no duplicate per-pathway definitions), but ML's critical requirements are unmet.
    const ml = run("ml_engineer");
    expect(ml.state).toBe("building_foundations");
    expect(ml.counts.critical.met).toBe(0);
    expect(ml.demonstrated).toEqual(["python"]);
    expect(evaluatePathway({ pathway: "ml_engineer", ledger: t2Pass("only-da"), events: [], ctx }).state).toBe("not_assessed");
  });
  it("one strong competency can never conceal a missing critical one", () => {
    const ledger = [...["sql.joins", "sql.aggregation_grain", "sql.null_handling", "business_logic.filters", "sql.aggregation"].flatMap((c) => [row(c, { sub: "x1", task: "t2_revenue" }), row(c, { sub: "x2", task: "t2_revenue" })]), row("data_validation", { task: "t1_clean" })];
    const p = da(ledger);
    expect(p.critical_unmet).toEqual(["data_cleaning.dedup"]);
    expect(p.state).toBe("approaching");
  });
});

describe("Scenario I: duplicate events", () => {
  it("the engine counts an exact duplicate row once", () => {
    const r = row("sql.joins", { sub: "d1", task: "t2_revenue" });
    const e = ev("sql.joins", [r, { ...r, id: "dup" }]);
    expect(e.supporting).toHaveLength(1);
    expect(e.confidence).toBe("medium");
  });
});

describe("Scenario J: revocation", () => {
  it("revoking accepted evidence withdraws the claim, changes readiness, keeps history; reinstating restores it", () => {
    const ledger = [...t2Pass("j1"), ...t2Pass("j2", "2026-11-10T00:00:00Z"), row("data_validation", { task: "t1_clean" })];
    const joins = ledger.filter((r) => r.competency === "sql.joins");
    const before = buildClaims("u", [ev("sql.joins", ledger)]);
    expect(before).toHaveLength(1);
    const revoked = joins.map((r) => event(r, "revoked", "operator:meritly", "grading defect in this attempt"));
    const e = ev("sql.joins", ledger, revoked);
    expect(e).toMatchObject({ level: 0, status: "needs_reassessment" });
    expect(buildClaims("u", [e])).toHaveLength(0);
    expect(withdrawn([e]).every((w) => w.status === "revoked" && /grading defect/.test(w.reason))).toBe(true);
    expect(da(ledger, revoked).state).toBe("approaching");
    const restored = [...revoked, ...joins.map((r) => ({ ...event(r, "reinstated", "operator:meritly", "defect was in the report, not the attempt"), created_at: "2026-11-30T00:00:00Z" }))];
    const back = buildClaims("u", [ev("sql.joins", ledger, restored)]);
    expect(back).toHaveLength(1);
    expect(back[0].claim_id).toBe(before[0].claim_id);
  });
});

describe("AI-derived evidence is provisional until reviewed", () => {
  it("a passed viva does not raise to L3 until a reviewer accepts it; then L3 with a reviewed-viva claim", () => {
    const base = t2Pass("v1");
    const viva = row("sql.joins", { sub: "v1", kind: "viva", level: 3, conf: "medium" });
    const e = ev("sql.joins", [...base, viva]);
    expect(e.level).toBe(2);
    expect(e.why_not_higher).toMatch(/pending review/);
    const accepted = ev("sql.joins", [...base, viva], [event(viva, "accepted")]);
    expect(accepted.level).toBe(3);
    expect(buildClaims("u", [accepted])[0].verification).toBe("hidden_tests_and_reviewed_viva");
  });
  it("a viva on a different submission than the L2 never confirms L3", () => {
    const viva = row("sql.joins", { sub: "other", kind: "viva", level: 3, conf: "medium" });
    expect(ev("sql.joins", [...t2Pass("v2"), viva], [event(viva, "accepted")]).level).toBe(2);
  });
  it("AI-rubric writing is pending review: insufficient evidence, readiness 'evidence_insufficient'", () => {
    const w = row("communication.stakeholder", { kind: "writing", task: "t3_explain", conf: "medium" });
    expect(ev("communication.stakeholder", [w])).toMatchObject({ status: "insufficient_evidence", level: 0 });
    expect(da([w]).requirements.find((r) => r.requirement.competency === "communication.stakeholder")!.gap).toBe("pending_review");
  });
});

describe("roadmap integration", () => {
  it("routes a requirement to an assessment that can reach its target (T2, not T1, for de-duplication at L2) and completes only on evidence", () => {
    const p = da([]);
    const targets = new Map(p.requirements.map((r) => [r.requirement.competency, r.requirement.target_level as number]));
    const states = new Map(p.requirements.map((r) => [r.requirement.competency, legacyState(r.evaluation, [], [])]));
    const gaps = p.requirements.map((r) => ({ node: { id: r.requirement.competency, label: r.label, skill: r.requirement.competency, skill_label: r.label, weight: 0, band: "High" as const, support: 0, assessable: r.in_scope, share: 1 }, state: states.get(r.requirement.competency)!, severity: 0.8, gap_priority: 10 - (r.priority_rank ?? 9) }));
    const plan = schedule({ gaps, taxonomy: { version: "t", skills: [] }, hoursPerWeek: 8, canReach: (t, c) => capFor(t, c) >= (targets.get(c) ?? 2) });
    const all = [...plan.items, ...plan.later];
    const dedupItems = all.filter((i) => i.targets.includes("data_cleaning.dedup") && i.task_id);
    expect(dedupItems.every((i) => i.task_id !== "t1_clean")).toBe(true);
    const t2 = all.find((i) => i.task_id === "t2_revenue")!;
    expect(itemStatus(t2, states, "2026-01-01T00:00:00Z", (c) => targets.get(c) ?? 2)).toBe("todo");
  });
});

// ------------------------------------------------------------------ repository guarantees
const A = "00000000-0000-4000-8000-0000000000aa";
const profile: Profile = { id: A, handle: "alice", display_name: null, education: null, year: null, interests: [], claimed_skills: [], hours_per_week: 8, target_weeks: null, target_role: "data_analyst", passport_public: false, is_demo: false, created_at: "2026-11-30T00:00:00Z" };

describe("repository guarantees (local store mirrors migration 0006)", () => {
  let local: LocalRepo;
  beforeEach(async () => {
    process.env.LOCAL_DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "meritly-evidence-"));
    local = new LocalRepo();
    await local.upsertProfile(profile);
  });
  it("Scenario I: the same completed event processed twice does not duplicate evidence", async () => {
    const sid = await local.insertSubmission({ user_id: A, task_id: "t2_revenue", kind: "sql", variant_seed: 1, answer: "select 1", grading: null, meta: {} });
    const r = { competency: "sql.joins", level: 2 as const, outcome: "passed" as const, ai_verified: false, source_submission: sid.id, source_kind: "sql" as const, reason: "x", confidence: "high" as const, assessed_at: "2026-11-01T00:00:00Z" };
    await local.appendEvidence(A, [r]);
    await local.appendEvidence(A, [r]);
    expect((await local.listEvidence(A))).toHaveLength(1);
  });
  it("students cannot change the status of their own evidence; operators can, with an audited actor", async () => {
    const sid = await local.insertSubmission({ user_id: A, task_id: "t2_revenue", kind: "sql", variant_seed: 1, answer: "select 1", grading: null, meta: {} });
    const [row1] = await local.appendEvidence(A, [{ competency: "sql.joins", level: 3, outcome: "passed", ai_verified: false, source_submission: sid.id, source_kind: "viva", reason: "viva", confidence: "medium", assessed_at: "2026-11-01T00:00:00Z" }]);
    const scoped = ownerScoped(local, A, false);
    await expect(scoped.appendEvidenceEvent({ evidence_id: row1.id, user_id: A, event: "accepted", reason: "self", actor: "reviewer:me", rule_version: "evidence@1", superseded_by: null })).rejects.toMatchObject({ code: "elevated_only" });
    await expect(local.appendEvidenceEvent({ evidence_id: row1.id, user_id: A, event: "accepted", reason: "ok", actor: "anyone", rule_version: "evidence@1", superseded_by: null })).rejects.toThrow(/invalid actor/);
    await expect(local.appendEvidenceEvent({ evidence_id: row1.id, user_id: "00000000-0000-4000-8000-0000000000bb", event: "accepted", reason: "ok", actor: "reviewer:asha", rule_version: "evidence@1", superseded_by: null })).rejects.toThrow(/does not match/);
    const e = await local.appendEvidenceEvent({ evidence_id: row1.id, user_id: A, event: "accepted", reason: "listened to the recording; answers correct", actor: "reviewer:asha", rule_version: "evidence@1", superseded_by: null });
    expect((await scoped.listEvidenceEvents(A)).map((x) => x.id)).toEqual([e.id]);
  });
});
