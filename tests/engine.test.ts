import { describe, expect, it } from "vitest";
import { allStates, competencyState, rowsFromClaims, rowsFromSqlGrading, rowsFromViva } from "@/lib/engine/evidence";
import { gapList, readiness } from "@/lib/engine/gaps";
import { competencyNodes, SkillWeight, Taxonomy } from "@/lib/engine/graph";
import { itemStatus, orderGaps, replanReasons, schedule } from "@/lib/engine/roadmap";
import type { EvidenceRow } from "@/lib/engine/types";
import taxonomyJson from "@/data/taxonomy/skills.json";

const taxonomy = taxonomyJson as Taxonomy;
const NOW = new Date("2026-11-29T12:00:00Z");
let n = 0;
const row = (p: Partial<EvidenceRow>): EvidenceRow => ({
  id: `r${n++}`, user_id: "u", competency: "sql.joins", level: 2, outcome: "passed", ai_verified: false,
  source_submission: "s1", source_kind: "sql", reason: "", confidence: "high", assessed_at: "2026-11-28T10:00:00Z", ...p,
});

describe("evidence ladder", () => {
  it("claims never raise a level", () => {
    const ledger = rowsFromClaims(["sql.joins"], NOW.toISOString()).map((r) => row(r));
    const s = competencyState(ledger, "sql.joins", NOW);
    expect(s.level).toBe(0);
    expect(s.state).toBe("unassessed");
    expect(s.claimed).toBe(true);
  });

  it("missing evidence is not zero: unassessed, weakness and stale are distinct", () => {
    const ledger = [
      row({ competency: "a", outcome: "failed", level: 0 }),
      row({ competency: "b", level: 2, assessed_at: "2026-08-01T00:00:00Z" }),
    ];
    expect(competencyState(ledger, "a", NOW).state).toBe("weakness");
    expect(competencyState(ledger, "b", NOW).state).toBe("stale");
    expect(competencyState(ledger, "c", NOW).state).toBe("unassessed");
  });

  it("current level = highest valid level; a later failure does not erase a pass", () => {
    const ledger = [row({ level: 2 }), row({ level: 0, outcome: "failed", assessed_at: "2026-11-29T00:00:00Z" })];
    expect(competencyState(ledger, "sql.joins", NOW).level).toBe(2);
  });

  it("low-confidence AI rows never upgrade and are flagged for review", () => {
    const s = competencyState([row({ level: 3, confidence: "low", source_kind: "viva" })], "sql.joins", NOW);
    expect(s.level).toBe(0);
    expect(s.needs_review).toHaveLength(1);
  });

  it("L2 only when every hidden test tagged with the competency passed", () => {
    const rows = rowsFromSqlGrading("s9", [
      { competency: "sql.joins", outcome: "passed", tests: ["t2_join_grain"] },
      { competency: "sql.aggregation_grain", outcome: "failed", tests: ["t2_refund_fanout"] },
      { competency: "sql.window_functions", outcome: "skipped", tests: ["t2_stretch_mom"] },
    ], NOW.toISOString());
    expect(rows.map((r) => [r.competency, r.level, r.outcome])).toEqual([["sql.joins", 2, "passed"], ["sql.aggregation_grain", 0, "failed"]]);
  });

  it("viva pass gives L3 only for competencies at L2 on that submission", () => {
    const ledger = [row({ competency: "sql.joins", source_submission: "s1" }), row({ competency: "sql.aggregation_grain", outcome: "failed", level: 0, source_submission: "s1" }), row({ competency: "sql.aggregation", source_submission: "s2" })];
    expect(rowsFromViva(ledger, "s1", 13, "high", NOW.toISOString()).map((r) => r.competency)).toEqual(["sql.joins"]);
    expect(rowsFromViva(ledger, "s1", 11, "high", NOW.toISOString())).toEqual([]);
    expect(rowsFromViva(ledger, "s1", 16, "low", NOW.toISOString())).toEqual([]);
  });

  it("AI-verified is a separate badge, not a level", () => {
    const s = competencyState([row({ level: 0, outcome: "verified", ai_verified: true, source_kind: "audit" })], "sql.joins", NOW);
    expect(s.ai_verified).toBe(true);
    expect(s.level).toBe(0);
  });
});

const weights: SkillWeight[] = [
  { skill: "sql", label: "SQL", weight: 90, band: "High", support: 40, jd_ids: [], required_count: 35, preferred_count: 5 },
  { skill: "excel", label: "Excel", weight: 70, band: "High", support: 30, jd_ids: [], required_count: 20, preferred_count: 10 },
  { skill: "power_bi", label: "Power BI", weight: 45, band: "Medium", support: 20, jd_ids: [], required_count: 10, preferred_count: 10 },
  { skill: "communication", label: "Communication", weight: 40, band: "Medium", support: 18, jd_ids: [], required_count: 10, preferred_count: 8 },
];

describe("gaps and readiness", () => {
  const nodes = competencyNodes(weights, taxonomy);

  it("expands skills into assessable competencies with weight x share", () => {
    const joins = nodes.find((x) => x.id === "sql.joins")!;
    expect(joins.weight).toBe(81);
    expect(joins.assessable).toBe(true);
    expect(nodes.find((x) => x.id === "excel")!.assessable).toBe(false);
  });

  it("orders gaps by weight x severity", () => {
    const ledger = [row({ competency: "sql.aggregation_grain", outcome: "failed", level: 0 }), row({ competency: "sql.joins", level: 2 })];
    const gaps = gapList(nodes, allStates(ledger, nodes.map((x) => x.id), NOW));
    expect(gaps[0].node.id).toBe("sql.aggregation_grain"); // 72 x 1.0
    expect(gaps[0].gap_priority).toBe(72);
    expect(gaps.find((g) => g.node.id === "sql.joins")!.gap_priority).toBeCloseTo(81 * 0.3);
  });

  it("readiness: demonstrated over assessed only, coverage, critical unassessed", () => {
    const ledger = [row({ competency: "sql.joins", level: 2 }), row({ competency: "sql.aggregation", level: 3 }), row({ competency: "sql.aggregation_grain", outcome: "failed", level: 0 })];
    const r = readiness(nodes, allStates(ledger, nodes.map((x) => x.id), NOW));
    // (81*75 + 81*100 + 72*0) / (81+81+72) = 14175/234 = 60.6
    expect(r.demonstrated).toBe(61);
    const total = nodes.reduce((a, x) => a + x.weight, 0);
    expect(r.coverage).toBe(Math.round((234 / total) * 100));
    expect(r.critical_unassessed_ids).toContain("excel");
    expect(r.critical_unassessed_ids).toContain("sql.null_handling");
  });

  it("readiness with no evidence is null demonstrated, not zero", () => {
    expect(readiness(nodes, allStates([], nodes.map((x) => x.id), NOW)).demonstrated).toBeNull();
  });
});

describe("roadmap scheduler", () => {
  const nodes = competencyNodes(weights, taxonomy);
  const ledger = [row({ competency: "sql.aggregation_grain", outcome: "failed", level: 0 }), row({ competency: "sql.joins", level: 2 })];
  const states = allStates(ledger, nodes.map((x) => x.id), NOW);
  const gaps = gapList(nodes, states);

  it("respects prerequisites (Excel before Power BI)", () => {
    const ids = orderGaps(gaps, taxonomy).map((g) => g.node.id);
    expect(ids.indexOf("excel")).toBeLessThan(ids.indexOf("power_bi"));
  });

  it("packs at most 1 learn + 1 evidence item per week within hours/week", () => {
    for (const h of [3, 5, 8, 10]) {
      const plan = schedule({ gaps, taxonomy, hoursPerWeek: h, targetWeeks: 12 });
      for (const w of plan.weeks) {
        expect(w.hours).toBeLessThanOrEqual(h + 1e-9);
        const its = plan.items.filter((i) => w.items.includes(i.id) && i.week_start === i.week_end);
        expect(its.filter((i) => i.kind === "learn").length).toBeLessThanOrEqual(1);
        expect(its.filter((i) => i.kind === "evidence" || i.kind === "retest").length).toBeLessThanOrEqual(1);
      }
      expect(plan.items.every((i) => i.week_end <= 12)).toBe(true);
    }
  });

  it("schedules a retest after learning for a weakness, never before", () => {
    const plan = schedule({ gaps, taxonomy, hoursPerWeek: 8 });
    const learn = plan.items.find((i) => i.kind === "learn" && i.targets.includes("sql.aggregation_grain"))!;
    const retest = plan.items.find((i) => i.kind === "retest" && i.targets.includes("sql.aggregation_grain"))!;
    expect(retest.task_id).toBe("t2_revenue");
    expect(retest.week_start).toBeGreaterThanOrEqual(learn.week_end);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(schedule({ gaps, taxonomy, hoursPerWeek: 8 }))).toEqual(JSON.stringify(schedule({ gaps, taxonomy, hoursPerWeek: 8 })));
  });

  it("re-plans after new evidence and marks the retest done", () => {
    const plan = schedule({ gaps, taxonomy, hoursPerWeek: 8 });
    const newLedger = [...ledger, row({ competency: "sql.aggregation_grain", level: 2, assessed_at: "2026-11-29T11:00:00Z", source_submission: "s2" })];
    const newStates = allStates(newLedger, nodes.map((x) => x.id), NOW);
    const reasons = replanReasons(plan, nodes, newStates);
    expect(reasons.some((r) => r.includes("Aggregation grain") && r.includes("Applied"))).toBe(true);
    const retest = plan.items.find((i) => i.kind === "retest" && i.targets.includes("sql.aggregation_grain"))!;
    expect(itemStatus(retest, newStates, "2026-11-28T12:00:00Z")).not.toBe("todo");
    const replanned = schedule({ gaps: gapList(nodes, newStates), taxonomy, hoursPerWeek: 8 });
    expect(replanned.items.some((i) => i.kind === "retest" && i.targets.includes("sql.aggregation_grain"))).toBe(false);
  });

  it("flags market weight shifts above 10 points", () => {
    const plan = schedule({ gaps, taxonomy, hoursPerWeek: 8 });
    const shifted = competencyNodes(weights.map((w) => (w.skill === "power_bi" ? { ...w, weight: 63 } : w)), taxonomy);
    expect(replanReasons(plan, shifted, states).some((r) => r.includes("Power BI") && r.includes("45 → 63"))).toBe(true);
  });
});
