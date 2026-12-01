/**
 * Roadmap scheduler (7.4). Deterministic: same gaps + hours => same plan.
 *
 * 1. Gaps sorted by gap_priority, then topologically ordered by prerequisites.
 * 2. Each gap maps to evidence-producing items from the library.
 * 3. Items are packed into weeks: at most 1 learning + 1 evidence item per week,
 *    within hours_per_week. A weakness gets a RETEST after its learning block.
 * 4. Replanning reasons are computed by diffing the plan's basis with the present.
 */
import { genericLearn, LIBRARY, LibraryItem, PREP_ITEMS } from "@/lib/tasks/projects";
import type { Taxonomy } from "./graph";
import type { Gap } from "./gaps";
import type { CompetencyNode, CompetencyState } from "./types";
import { LEVEL_NAMES } from "./evidence";

export type PlanKind = "learn" | "evidence" | "retest" | "prep";

export interface PlanFact {
  competency: string;
  label: string;
  weight: number;
  band: string;
  support: number;
  state: string;
  level: number;
  gap_priority: number;
}

export interface PlanItem {
  id: string;
  library_id: string;
  kind: PlanKind;
  title: string;
  focus: string;
  targets: string[];
  est_hours: number;
  evidence_rule: string;
  verification: LibraryItem["verification"];
  task_id?: string;
  resources?: LibraryItem["resources"];
  deliverable: string;
  week_start: number;
  week_end: number;
  facts: PlanFact[];
}

export interface Plan {
  hours_per_week: number;
  target_weeks: number | null;
  items: PlanItem[];
  later: PlanItem[];
  weeks: { week: number; hours: number; items: string[] }[];
  total_hours: number;
  basis: { states: Record<string, string>; weights: Record<string, number> };
  engine_version: string;
}

export const ROADMAP_ENGINE = "roadmap-1.0.0";
const MAX_WEEKS = 26;

/** Topological order: a gap's prerequisite-skill gaps come first; otherwise keep priority order. */
export function orderGaps(gaps: Gap[], taxonomy: Taxonomy): Gap[] {
  const prereq = new Map(taxonomy.skills.map((s) => [s.id, s.prerequisites]));
  const out: Gap[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();
  const visit = (g: Gap) => {
    if (seen.has(g.node.id) || visiting.has(g.node.id)) return;
    visiting.add(g.node.id);
    for (const p of prereq.get(g.node.skill) ?? []) for (const pg of gaps) if (pg.node.skill === p && pg.node.id !== g.node.id) visit(pg);
    visiting.delete(g.node.id);
    seen.add(g.node.id);
    out.push(g);
  };
  for (const g of gaps) visit(g);
  return out;
}

function findLearn(node: CompetencyNode): LibraryItem {
  return LIBRARY.find((i) => i.kind === "learn" && i.targets.includes(node.id))
    ?? LIBRARY.find((i) => i.kind === "learn" && i.targets.includes(node.skill))
    ?? genericLearn(node.id, node.label);
}

/** canReach: whether a graded task can evidence the competency at its pathway target (evidence engine caps). */
function findEvidence(node: CompetencyNode, canReach?: (taskId: string, competency: string) => boolean): LibraryItem | null {
  const cands = LIBRARY.filter((i) => i.kind === "evidence" && (i.targets.includes(node.id) || i.targets.includes(node.skill)) && !i.id.startsWith("ev.project"))
    .filter((i) => !canReach || !i.task_id || i.id === "ev.audit" || canReach(i.task_id, node.id));
  // Prefer items that grant a level (graded tasks), then the audit (badge only), then artefacts; then the smallest.
  const rank = (i: LibraryItem) => (i.verification === "graded" ? (i.id === "ev.audit" ? 1 : 0) : 2);
  return cands.sort((a, b) => rank(a) - rank(b) || a.est_hours - b.est_hours)[0] ?? null;
}

const AUDIT_ITEM = LIBRARY.find((i) => i.id === "ev.audit")!;

const fact = (g: Gap): PlanFact => ({
  competency: g.node.id, label: g.node.label, weight: g.node.weight, band: g.node.band, support: g.node.support,
  state: g.state.state, level: g.state.level, gap_priority: g.gap_priority,
});

export interface ScheduleInput {
  gaps: Gap[];
  taxonomy: Taxonomy;
  hoursPerWeek: number;
  targetWeeks?: number | null;
  /** from the evidence engine: can this graded task evidence the competency at its target level? */
  canReach?: (taskId: string, competency: string) => boolean;
}

export function schedule({ gaps, taxonomy, hoursPerWeek, targetWeeks = null, canReach }: ScheduleInput): Plan {
  const cap = Math.max(1, hoursPerWeek);
  const horizon = Math.min(MAX_WEEKS, targetWeeks ?? MAX_WEEKS);
  const ordered = orderGaps(gaps.filter((g) => g.severity > 0), taxonomy);

  // ---- 1. map gaps to items (dedupe shared evidence tasks)
  const items: PlanItem[] = [];
  const byKey = new Map<string, PlanItem>();
  const add = (lib: LibraryItem, kind: PlanKind, g: Gap) => {
    const key = `${lib.id}|${kind === "retest" ? "evidence" : kind}`;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.targets.includes(g.node.id)) (existing.targets.push(g.node.id), existing.facts.push(fact(g)));
      if (kind === "retest") existing.kind = "retest";
      return;
    }
    const it: PlanItem = {
      id: kind === "retest" ? `${lib.id}#retest` : lib.id, library_id: lib.id, kind, title: lib.title, focus: g.node.label,
      targets: [g.node.id], est_hours: lib.est_hours, evidence_rule: lib.evidence_rule, verification: lib.verification,
      task_id: lib.task_id, resources: lib.resources, deliverable: lib.deliverable, week_start: 0, week_end: 0, facts: [fact(g)],
    };
    byKey.set(key, it);
    items.push(it);
  };
  for (const g of ordered) {
    const st = g.state.state;
    const ev = findEvidence(g.node, canReach);
    if (st === "weakness") { add(findLearn(g.node), "learn", g); if (ev) add(ev, "retest", g); }
    else if (st === "unassessed") { add(findLearn(g.node), "learn", g); if (ev) add(ev, "evidence", g); }
    else if (st === "recalled") { if (ev) add(ev, "evidence", g); else add(findLearn(g.node), "learn", g); }
    else if (st === "stale") { if (ev) add(ev, "retest", g); }
    else if (g.state.level === 2) {
      add({ ...PREP_ITEMS[0], id: "prep.viva", title: "Defend your work in a viva", task_id: undefined }, "evidence", g);
      if (!g.state.ai_verified && AUDIT_ITEM.targets.includes(g.node.id)) add(AUDIT_ITEM, "evidence", g);
    }
  }

  // ---- 2. pack into weeks: <= 1 learn + <= 1 evidence per week, within capacity
  type Slot = { learn: boolean; evidence: boolean; hours: number; items: string[] };
  const weeks: Slot[] = [];
  const week = (i: number) => (weeks[i] ??= { learn: false, evidence: false, hours: 0, items: [] });
  const later: PlanItem[] = [];
  const doneWeekOf = new Map<string, number>();

  for (const it of items) {
    const slot: "learn" | "evidence" = it.kind === "learn" ? "learn" : "evidence";
    // An evidence/retest item goes no earlier than the learning item for the same targets.
    let earliest = 0;
    for (const t of it.targets) earliest = Math.max(earliest, doneWeekOf.get(`learn:${t}`) ?? 0);
    const span = Math.max(1, Math.ceil(it.est_hours / cap));
    let placed = -1;
    for (let w = earliest; w < horizon; w++) {
      if (span === 1) {
        const s = week(w);
        if (!s[slot] && s.hours + it.est_hours <= cap + 1e-9) { placed = w; break; }
      } else {
        const free = Array.from({ length: span }, (_, k) => w + k < horizon && !week(w + k).learn && !week(w + k).evidence && week(w + k).hours === 0).every(Boolean);
        if (free) { placed = w; break; }
      }
    }
    if (placed < 0) { later.push(it); continue; }
    it.week_start = placed + 1;
    it.week_end = placed + span;
    for (let k = 0; k < span; k++) {
      const s = week(placed + k);
      s[slot] = true;
      if (span > 1) s.learn = s.evidence = true;
      s.hours += span > 1 ? Math.min(cap, it.est_hours - cap * k) : it.est_hours;
      s.items.push(it.id);
    }
    if (it.kind === "learn") for (const t of it.targets) doneWeekOf.set(`learn:${t}`, placed + span - 1);
  }

  // ---- 3. prepare for opportunities, after the gap work
  const lastUsed = weeks.reduce((m, s, i) => (s && s.items.length ? i : m), -1);
  let w = lastUsed + 1;
  for (const p of PREP_ITEMS.slice(1)) {
    const it: PlanItem = { id: p.id, library_id: p.id, kind: "prep", title: p.title, focus: "Prepare for opportunities", targets: [], est_hours: p.est_hours, evidence_rule: p.evidence_rule, verification: p.verification, deliverable: p.deliverable, week_start: 0, week_end: 0, facts: [] };
    if (w < horizon) {
      const s = week(w);
      if (s.hours + p.est_hours > cap) w++;
      if (w < horizon) {
        const s2 = week(w);
        it.week_start = it.week_end = w + 1;
        s2.hours += p.est_hours;
        s2.items.push(it.id);
        items.push(it);
        continue;
      }
    }
    later.push(it);
  }

  const scheduled = items.filter((i) => i.week_start > 0).sort((a, b) => a.week_start - b.week_start || (a.kind === "learn" ? -1 : 1));
  const basis = {
    states: Object.fromEntries(gaps.map((g) => [g.node.id, `${g.state.state}:${g.state.level}`])),
    weights: Object.fromEntries(gaps.map((g) => [g.node.id, g.node.weight])),
  };
  return {
    hours_per_week: hoursPerWeek,
    target_weeks: targetWeeks,
    items: scheduled,
    later,
    weeks: weeks.map((s, i) => ({ week: i + 1, hours: Math.round((s?.hours ?? 0) * 10) / 10, items: s?.items ?? [] })).filter((x) => x.items.length),
    total_hours: Math.round(scheduled.reduce((a, i) => a + i.est_hours, 0) * 10) / 10,
    basis,
    engine_version: ROADMAP_ENGINE,
  };
}

export type ItemStatus = "done" | "in_progress" | "todo" | "unverified";

/**
 * Status from the live evidence state (never stored, always recomputed). An item is done only when
 * accepted evidence reaches each target's required level: finishing the activity alone never is.
 */
export function itemStatus(it: PlanItem, states: Map<string, CompetencyState>, generatedAt: string, targetLevel: (competency: string) => number = () => 2): ItemStatus {
  const ss = it.targets.map((t) => states.get(t)).filter(Boolean) as CompetencyState[];
  if (it.kind === "prep") return "todo";
  if (it.verification === "artefact") return "unverified";
  const need = (c: string) => (it.library_id === "prep.viva" ? 3 : targetLevel(c));
  if (ss.length && ss.every((s) => s.level >= need(s.competency) && !s.stale)) return "done";
  if (it.library_id === "ev.audit" && ss.length && ss.every((s) => s.ai_verified)) return "done";
  if (ss.some((s) => s.last_assessed_at && s.last_assessed_at > generatedAt)) return "in_progress";
  return "todo";
}

/** Why the roadmap should be (or was) re-planned. Empty = still current. */
export function replanReasons(plan: Plan, nodes: CompetencyNode[], states: Map<string, CompetencyState>, labels: Record<string, string> = {}): string[] {
  const reasons: string[] = [];
  for (const n of nodes) {
    const was = plan.basis.states[n.id];
    const s = states.get(n.id);
    const now = s ? `${s.state}:${s.level}` : undefined;
    if (was && now && was !== now) {
      const [ws] = was.split(":");
      reasons.push(`New evidence: ${labels[n.id] ?? n.label} is now ${s!.state === "strength" ? LEVEL_NAMES[s!.level] : s!.state} (was ${ws}).`);
    }
    const ww = plan.basis.weights[n.id];
    if (ww !== undefined && Math.abs(ww - n.weight) > 10) reasons.push(`Market weight for ${n.label} moved ${ww} → ${n.weight}.`);
    if (ww === undefined && n.weight >= 30) reasons.push(`${n.label} entered the role graph (weight ${n.weight}).`);
  }
  return reasons;
}
