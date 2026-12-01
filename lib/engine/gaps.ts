/**
 * SUPERSEDED by lib/evidence/pathway.ts (Persona 06: curated requirements, gap classes, readiness
 * states). No page uses this module any more; it is kept for its unit tests and the Gap type the
 * roadmap scheduler consumes. Do not use readiness() for new code: it reports a percentage.
 *
 * Gap analysis and readiness (6.9). Pure functions.
 *
 *   gap_priority = weight x severity
 *   severity: weakness 1.0, unassessed 0.8, L1 0.6, stale 0.5, L2 0.3, L3 0
 *
 * Readiness is never one opaque %:
 *   demonstrated = sum(w x s) / sum(w) over ASSESSED competencies   (s: L1=40, L2=75, L3=100, weakness=0)
 *   coverage     = sum(w over assessed) / sum(w over all)
 *   + critical unassessed count, freshness, AI-verified count
 */
import type { CompetencyNode, CompetencyState } from "./types";

export function severity(s: CompetencyState): number {
  if (s.state === "weakness") return 1.0;
  if (s.state === "unassessed") return 0.8;
  if (s.state === "recalled") return 0.6;
  if (s.state === "stale") return 0.5;
  if (s.level === 2) return 0.3;
  return 0; // L3
}

export interface Gap {
  node: CompetencyNode;
  state: CompetencyState;
  severity: number;
  gap_priority: number;
}

export function gapList(nodes: CompetencyNode[], states: Map<string, CompetencyState>): Gap[] {
  return nodes
    .map((node) => {
      const state = states.get(node.id)!;
      const sev = severity(state);
      return { node, state, severity: sev, gap_priority: Math.round(node.weight * sev * 10) / 10 };
    })
    .sort((a, b) => b.gap_priority - a.gap_priority || b.node.weight - a.node.weight || a.node.id.localeCompare(b.node.id));
}

export const LEVEL_SCORE: Record<number, number> = { 1: 40, 2: 75, 3: 100 };

export const isAssessed = (s: CompetencyState) => s.state !== "unassessed";
const score = (s: CompetencyState) => (s.state === "weakness" && s.level < 1 ? 0 : LEVEL_SCORE[s.level] ?? 0);

export interface Readiness {
  /** 0-100 or null when nothing has been assessed yet */
  demonstrated: number | null;
  /** 0-100 */
  coverage: number;
  critical_unassessed: number;
  critical_unassessed_ids: string[];
  assessed_count: number;
  total_count: number;
  stale_count: number;
  /** % of assessed competencies whose evidence is fresh (< 60 days) */
  freshness: number | null;
  ai_verified_count: number;
  /** contributions so every number can be traced */
  breakdown: { id: string; weight: number; score: number | null; state: string }[];
}

export function readiness(nodes: CompetencyNode[], states: Map<string, CompetencyState>): Readiness {
  const all = nodes.map((n) => ({ n, s: states.get(n.id)! }));
  const assessed = all.filter(({ s }) => isAssessed(s));
  const wAll = all.reduce((a, { n }) => a + n.weight, 0);
  const wAss = assessed.reduce((a, { n }) => a + n.weight, 0);
  const demonstrated = wAss > 0 ? Math.round(assessed.reduce((a, { n, s }) => a + n.weight * score(s), 0) / wAss) : null;
  const critical = all.filter(({ n, s }) => n.band === "High" && !isAssessed(s));
  const stale = assessed.filter(({ s }) => s.stale).length;
  return {
    demonstrated,
    coverage: wAll > 0 ? Math.round((wAss / wAll) * 100) : 0,
    critical_unassessed: critical.length,
    critical_unassessed_ids: critical.map(({ n }) => n.id),
    assessed_count: assessed.length,
    total_count: all.length,
    stale_count: stale,
    freshness: assessed.length ? Math.round(((assessed.length - stale) / assessed.length) * 100) : null,
    ai_verified_count: all.filter(({ s }) => s.ai_verified).length,
    breakdown: all.map(({ n, s }) => ({ id: n.id, weight: n.weight, score: isAssessed(s) ? score(s) : null, state: s.state })),
  };
}
