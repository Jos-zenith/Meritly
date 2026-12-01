/**
 * Server-side entry point of the evidence engine: loads the ledger, lifecycle events and submission
 * index for ONE student, evaluates every relevant competency, every pathway, and the Passport claims.
 * Computed per request from authoritative data, so nothing stale is ever presented as current.
 *
 * Also produces the legacy shapes (CompetencyNode / CompetencyState / Gap) that the roadmap
 * scheduler consumes, so the roadmap is driven by this engine's gaps and priorities.
 */
import "server-only";
import type { Repo } from "@/lib/db/repo";
import type { Profile } from "@/lib/db/types";
import type { CompetencyNode, CompetencyState, EvidenceRow, GapState, Level } from "@/lib/engine/types";
import type { Gap } from "@/lib/engine/gaps";
import { competencyNodes } from "@/lib/engine/graph";
import { claimedCompetencies } from "@/lib/engine/graph";
import { latestSnapshot, taxonomy } from "@/lib/services/market";
import type { Role } from "@/lib/market/types";
import { evaluateCompetency, type CompetencyEvaluation, type EvalContext } from "./evaluate";
import type { EvidenceEvent } from "./lifecycle";
import { buildClaims, withdrawn } from "./passport";
import { competencyLabel, parentOf, PATHWAYS } from "./model";
import { evaluatePathway, PATHWAY_IDS, type GapClass, type PathwayResult } from "./pathway";

const BAND = { critical: "High", important: "Medium", supporting: "Low" } as const;
const SEVERITY: Record<GapClass, number> = { attempted_not_demonstrated: 1, not_demonstrated: 0.8, below_target: 0.6, needs_reassessment: 0.5, insufficient_confidence: 0.4, pending_review: 0.3, out_of_scope: 0.2, sufficient: 0 };

export function demandFor(role: string) {
  const snap = latestSnapshot(role as Role);
  if (!snap) return () => null;
  const nodes = competencyNodes(snap.weights, taxonomy, { minWeight: 0 });
  return (competency: string) => {
    const n = nodes.find((x) => x.id === competency) ?? nodes.find((x) => x.id === parentOf(competency));
    return n ? { weight: n.weight, support: n.support, n: snap.jd_count } : null;
  };
}

/** Legacy CompetencyState for pages and the roadmap scheduler, derived from an evaluation. */
export function legacyState(e: CompetencyEvaluation, ledger: EvidenceRow[], claimed: string[]): CompetencyState {
  const byId = new Map(ledger.map((r) => [r.id, r]));
  const state: GapState = e.status === "needs_reassessment" ? "stale" : e.level >= 2 ? (e.reassessment_suggested ? "stale" : "strength") : e.level === 1 ? "recalled" : e.status === "not_yet_demonstrated" ? "weakness" : "unassessed";
  return {
    competency: e.competency, level: e.level as Level, state, stale: e.status === "needs_reassessment" || e.reassessment_suggested,
    ai_verified: ledger.some((r) => r.competency === e.competency && r.ai_verified && r.outcome === "verified" && r.confidence !== "low"),
    claimed: claimed.includes(e.competency) || ledger.some((r) => r.competency === e.competency && r.outcome === "claimed"),
    last_assessed_at: e.last_evidence_at,
    evidence: [...e.supporting, ...e.failures].map((x) => byId.get(x.evidence_id)).filter((x): x is EvidenceRow => !!x),
    needs_review: e.pending.map((x) => byId.get(x.evidence_id)).filter((x): x is EvidenceRow => !!x),
  };
}

export interface StudentEvidence {
  role: string;
  ledger: EvidenceRow[];
  events: EvidenceEvent[];
  pathway: PathwayResult;
  pathways: Record<string, PathwayResult>;
  evaluations: CompetencyEvaluation[];
  claims: ReturnType<typeof buildClaims>;
  withdrawn: ReturnType<typeof withdrawn>;
  /** legacy shapes for the roadmap scheduler and older views */
  nodes: CompetencyNode[];
  states: Map<string, CompetencyState>;
  gaps: Gap[];
}

export async function studentEvidence(repo: Repo, profile: Profile, role: string, now = new Date()): Promise<StudentEvidence> {
  const [ledger, events, subs] = await Promise.all([repo.listEvidence(profile.id), repo.listEvidenceEvents(profile.id), repo.listSubmissions(profile.id)]);
  const taskOf = new Map(subs.map((s) => [s.id, s.task_id]));
  const ctx: EvalContext = { now, submissionAssessment: (id) => (id ? taskOf.get(id) ?? null : null) };
  const pathways = Object.fromEntries(PATHWAY_IDS.map((p) => [p, evaluatePathway({ pathway: p, ledger, events, ctx, demand: demandFor(PATHWAYS.pathways[p].market_family) })]));
  const pathway = pathways[role] ?? pathways.data_analyst;
  // Every competency with evidence or a requirement, evaluated once.
  const ids = [...new Set([...ledger.filter((r) => r.outcome !== "claimed").map((r) => r.competency), ...Object.values(PATHWAYS.pathways).flatMap((p) => p.requirements.map((r) => r.competency))])];
  const evaluations = ids.map((c) => evaluateCompetency(c, ledger, events, ctx));
  const claimed = claimedCompetencies(profile.claimed_skills, taxonomy);

  // Legacy shapes, from the target pathway's requirements, in this engine's priority order.
  const open = pathway.requirements.filter((r) => r.priority_rank !== null).length;
  const nodes: CompetencyNode[] = pathway.requirements.map((r) => ({
    id: r.requirement.competency, label: r.label, skill: parentOf(r.requirement.competency), skill_label: competencyLabel(parentOf(r.requirement.competency)),
    weight: r.demand?.weight ?? 0, band: BAND[r.requirement.criticality], support: r.demand?.support ?? 0, assessable: r.in_scope, share: 1,
  }));
  const states = new Map(pathway.requirements.map((r) => [r.requirement.competency, legacyState(r.evaluation, ledger, claimed)]));
  const gaps: Gap[] = pathway.requirements.map((r, i) => ({
    node: nodes[i], state: states.get(r.requirement.competency)!, severity: SEVERITY[r.gap],
    gap_priority: r.priority_rank === null ? 0 : open - r.priority_rank + 1,
  })).sort((a, b) => b.gap_priority - a.gap_priority || a.node.id.localeCompare(b.node.id));

  return { role: pathway.pathway, ledger, events, pathway, pathways, evaluations, claims: buildClaims(profile.id, evaluations), withdrawn: withdrawn(evaluations), nodes, states, gaps };
}
