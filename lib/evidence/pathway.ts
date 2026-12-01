/**
 * Skill-gap and readiness engine (gaps@1, readiness@1). Pure and deterministic.
 *
 * Gap         a curated pathway requirement (target level, criticality) compared with the
 *             competency evaluation. Classes distinguish "no evidence" from "attempted, not yet".
 * Priority    an ordered comparison with stated reasons, never an opaque score:
 *             criticality > actionable now > attempted before > prerequisite first > size of gap > market demand
 * Readiness   pathway-specific state gated by critical requirements; explained with counts and
 *             named requirements, never a percentage. Out-of-scope requirements are listed, not counted.
 */
import type { EvidenceRow } from "@/lib/engine/types";
import { LIBRARY } from "@/lib/tasks/projects";
import { T1, T2, T3 } from "@/lib/tasks/catalog";
import { ASSESSMENTS } from "@/lib/assessment/registry";
import { evaluateCompetency, type CompetencyEvaluation, type EvalContext } from "./evaluate";
import type { EvidenceEvent } from "./lifecycle";
import { assessableMax, capFor, COMPETENCY_MODEL_VERSION, competencyLabel, EVALUATION_VERSION, PATHWAYS, prerequisitesOf, PROFICIENCY, type Criticality, type Level, type Requirement } from "./model";

export const GAPS_VERSION = "gaps@1";

export type GapClass = "sufficient" | "insufficient_confidence" | "needs_reassessment" | "below_target" | "attempted_not_demonstrated" | "pending_review" | "not_demonstrated" | "out_of_scope";

export const GAP_LABEL: Record<GapClass, string> = {
  sufficient: "Sufficiently demonstrated",
  insufficient_confidence: "Demonstrated, confidence too low",
  needs_reassessment: "Evidence needs reassessment",
  below_target: "Demonstrated below the target level",
  attempted_not_demonstrated: "Attempted, not yet demonstrated",
  pending_review: "Evidence pending review",
  not_demonstrated: "Not yet demonstrated (no evidence)",
  out_of_scope: "Not yet assessable in Meritly",
};

export interface Action {
  kind: "assessment" | "learn_then_assessment" | "review" | "none";
  title: string;
  steps: string[];
  href: string | null;
  completion_criteria: string;
  expected_outcome: string;
  learn_item: string | null;
}

export interface RequirementResult {
  requirement: Requirement;
  label: string;
  evaluation: CompetencyEvaluation;
  in_scope: boolean;
  gap: GapClass;
  met: boolean;
  /** evidence that shows the gap (latest failure, highest level reached, or none) */
  gap_evidence: string;
  priority_rank: number | null;
  priority_reasons: string[];
  action: Action;
  demand: { weight: number; support: number; n: number } | null;
}

export type ReadinessState = "not_assessed" | "evidence_insufficient" | "building_foundations" | "developing_capability" | "approaching" | "meets";

export const READINESS_LABEL: Record<ReadinessState, string> = {
  not_assessed: "Not assessed yet",
  evidence_insufficient: "Evidence insufficient",
  building_foundations: "Building foundations",
  developing_capability: "Developing capability",
  approaching: "Approaching pathway requirements",
  meets: "Meets the defined pathway evidence requirements",
};

export interface PathwayResult {
  pathway: string;
  label: string;
  pathway_status: "active" | "pilot";
  state: ReadinessState;
  state_label: string;
  explanation: string[];
  counts: Record<Criticality, { met: number; in_scope: number; total: number }>;
  requirements: RequirementResult[];
  demonstrated: string[];
  unmet: { competency: string; gap: GapClass }[];
  critical_unmet: string[];
  out_of_scope: string[];
  supporting_evidence: string[];
  next_action: { competency: string; label: string; action: Action; reasons: string[] } | null;
  claim: string;
  versions: { pathways: string; readiness: string; gaps: string; evaluation: string; proficiency: string; competency_model: string };
  computed_at: string;
}

const RANK: Record<Criticality, number> = { critical: 3, important: 2, supporting: 1 };
const CONF: Record<string, number> = { high: 3, medium: 2, low: 1 };

function assessmentLink(id: string): { title: string; href: string } {
  if (id === "da.quickkart.clean") return { title: `${T1.title} (T1)`, href: `/assess/${T1.id}` };
  if (id === "da.quickkart.revenue") return { title: `${T2.title} (T2)`, href: `/assess/${T2.id}` };
  if (id === "t3_explain") return { title: `${T3.title} (T3)`, href: `/assess/${T3.id}` };
  const v = ASSESSMENTS.find((a) => a.assessment_id === id);
  return { title: v?.title ?? id, href: `/assess/code/${id}` };
}

function classifyGap(req: Requirement, ev: CompetencyEvaluation, inScope: boolean): GapClass {
  if (ev.level >= req.target_level) {
    if (ev.status === "needs_reassessment") return "needs_reassessment";
    return ev.confidence && CONF[ev.confidence] >= 2 ? "sufficient" : "insufficient_confidence";
  }
  if (ev.status === "needs_reassessment") return "needs_reassessment";
  if (ev.level >= 1) return "below_target";
  if (ev.status === "not_yet_demonstrated") return "attempted_not_demonstrated";
  if (ev.status === "insufficient_evidence" && ev.pending.length) return "pending_review";
  if (!inScope) return "out_of_scope";
  return "not_demonstrated";
}

function actionFor(req: Requirement, ev: CompetencyEvaluation, gap: GapClass): Action {
  const label = competencyLabel(req.competency);
  if (gap === "sufficient") return { kind: "none", title: "Requirement met", steps: [], href: null, completion_criteria: "Met.", expected_outcome: "—", learn_item: null };
  if (gap === "pending_review") return { kind: "review", title: "Wait for review of your provisional evidence", steps: ["A reviewer checks AI-assessed results before they count."], href: null, completion_criteria: "A reviewer accepts the evidence (or rejects it with a reason).", expected_outcome: `${label} counts at the reviewed level.`, learn_item: null };
  if (gap === "out_of_scope") {
    const learn = LIBRARY.find((i) => i.kind === "learn" && i.targets.includes(req.competency));
    return { kind: "none", title: learn ? learn.title : `Build ${label} outside Meritly`, steps: learn ? [learn.deliverable] : [], href: null, completion_criteria: "Not verifiable in Meritly yet: completing this activity does not change your evidence.", expected_outcome: "Preparation only.", learn_item: learn?.id ?? null };
  }
  const qualifying = assessableMax(req.competency).assessments.filter((a) => capFor(a.assessment, req.competency) >= req.target_level).map((a) => a.assessment);
  const target = qualifying[0] ? assessmentLink(qualifying[0]) : null;
  const learn = LIBRARY.find((i) => i.kind === "learn" && i.targets.includes(req.competency));
  const lastFail = ev.failures.at(-1);
  const steps: string[] = [];
  if (gap === "attempted_not_demonstrated" || gap === "needs_reassessment" || (gap === "below_target" && lastFail)) {
    if (learn) steps.push(`${learn.title}: ${learn.deliverable}`);
    steps.push(`Then take a fresh attempt of ${target?.title ?? "the assessment"}: new hidden data, so fix the rule, not the specific case.`);
  } else if (gap === "insufficient_confidence") {
    steps.push(`Repeat ${target?.title ?? "the assessment"} on a fresh attempt: a second independent pass raises confidence.`);
  } else {
    if (learn && gap === "not_demonstrated") steps.push(`Optional preparation: ${learn.title}.`);
    steps.push(`Take ${target?.title ?? "the assessment"}.`);
  }
  return {
    kind: learn && steps.length > 1 ? "learn_then_assessment" : "assessment",
    title: gap === "insufficient_confidence" ? `Confirm ${label} with a second attempt` : `Demonstrate ${label} at L${req.target_level}`,
    steps, href: target?.href ?? null,
    completion_criteria: `Every hidden check that tests ${label} passes on every unseen dataset in ${target?.title ?? "a qualifying assessment"}. Finishing the learning activity alone does not change your level.`,
    expected_outcome: `${label} reaches L${req.target_level}${gap === "insufficient_confidence" ? " with higher confidence" : ""}.`,
    learn_item: learn?.id ?? null,
  };
}

function gapEvidence(ev: CompetencyEvaluation): string {
  if (ev.conflicting.length) return `Later failure(s) after the demonstration: ${ev.conflicting.map((f) => `${f.assessment ?? f.source_kind} ${f.assessed_at.slice(0, 10)}`).join(", ")}.`;
  if (ev.level >= 1) return `Highest supported level L${ev.level} (${ev.why})`;
  if (ev.failures.length) return `${ev.failures.length} attempt(s) without a pass; latest ${ev.failures.at(-1)!.assessed_at.slice(0, 10)}: ${ev.failures.at(-1)!.reason}`;
  if (ev.pending.length) return `Provisional evidence awaiting review: ${ev.pending.map((p) => p.source_kind).join(", ")}.`;
  return "No evidence yet (this is not evidence of inability).";
}

export interface PathwayInput {
  pathway: string;
  ledger: EvidenceRow[];
  events: EvidenceEvent[];
  ctx: EvalContext;
  /** market demand signal by competency (Persona 02 snapshot), optional */
  demand?: (competency: string) => { weight: number; support: number; n: number } | null;
}

export function evaluatePathway(input: PathwayInput): PathwayResult {
  const pw = PATHWAYS.pathways[input.pathway];
  if (!pw) throw new Error(`unknown pathway ${input.pathway}`);
  const results: RequirementResult[] = pw.requirements.map((req) => {
    const evaluation = evaluateCompetency(req.competency, input.ledger, input.events, input.ctx);
    const in_scope = assessableMax(req.competency).level >= req.target_level;
    const gap = classifyGap(req, evaluation, in_scope);
    return { requirement: req, label: competencyLabel(req.competency), evaluation, in_scope, gap, met: gap === "sufficient", gap_evidence: gapEvidence(evaluation), priority_rank: null, priority_reasons: [], action: actionFor(req, evaluation, gap), demand: input.demand?.(req.competency) ?? null };
  });

  // ---- prioritisation: ordered comparison, every step stated
  const open = results.filter((r) => !r.met);
  const key = (r: RequirementResult) => {
    const blocksPrereq = results.some((o) => !o.met && prerequisitesOf(o.requirement.competency).includes(r.requirement.competency));
    return [RANK[r.requirement.criticality], r.in_scope && r.gap !== "pending_review" ? 1 : 0, ["attempted_not_demonstrated", "below_target", "needs_reassessment", "insufficient_confidence"].includes(r.gap) ? 1 : 0, blocksPrereq ? 1 : 0, r.requirement.target_level - r.evaluation.level, r.demand?.weight ?? 0];
  };
  open.sort((a, b) => { const ka = key(a), kb = key(b); for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i]; return a.requirement.competency.localeCompare(b.requirement.competency); });
  open.forEach((r, i) => {
    r.priority_rank = i + 1;
    const reasons = [`${r.requirement.criticality[0].toUpperCase()}${r.requirement.criticality.slice(1)} requirement for ${pw.label}: ${r.requirement.rationale}`];
    reasons.push(r.in_scope ? (r.gap === "pending_review" ? "Waiting on review, so no action from you yet." : "You can demonstrate it in Meritly now.") : "Not yet assessable in Meritly, so it cannot be verified here.");
    if (["attempted_not_demonstrated", "below_target", "needs_reassessment", "insufficient_confidence"].includes(r.gap)) reasons.push(`You have already worked on it: ${r.gap_evidence}`);
    const blocks = results.filter((o) => !o.met && prerequisitesOf(o.requirement.competency).includes(r.requirement.competency)).map((o) => o.label);
    if (blocks.length) reasons.push(`Prerequisite for: ${blocks.join(", ")}.`);
    reasons.push(`Gap: L${r.evaluation.level} now, L${r.requirement.target_level} required.`);
    if (r.demand) reasons.push(`Market signal: in ${r.demand.support} of ${r.demand.n} postings in the current snapshot (tie-breaker only).`);
    r.priority_reasons = reasons;
  });

  // ---- readiness
  const counts = { critical: { met: 0, in_scope: 0, total: 0 }, important: { met: 0, in_scope: 0, total: 0 }, supporting: { met: 0, in_scope: 0, total: 0 } } as PathwayResult["counts"];
  for (const r of results) { const c = counts[r.requirement.criticality]; c.total++; if (r.in_scope) c.in_scope++; if (r.met) c.met++; }
  const inScope = results.filter((r) => r.in_scope);
  const crit = inScope.filter((r) => r.requirement.criticality === "critical");
  const imp = inScope.filter((r) => r.requirement.criticality === "important");
  const anyEvidence = inScope.some((r) => r.evaluation.status !== "not_assessed");
  const anyAccepted = inScope.some((r) => r.evaluation.level > 0 || r.evaluation.status === "not_yet_demonstrated" || r.evaluation.status === "needs_reassessment");
  const critMet = crit.filter((r) => r.met).length;
  const critReached = crit.filter((r) => r.evaluation.level >= r.requirement.target_level && r.evaluation.status !== "needs_reassessment").length;
  const impMet = imp.filter((r) => r.met).length;
  const frac = PATHWAYS.readiness_rules.important_met_fraction_for_meets;
  let state: ReadinessState;
  if (!anyEvidence) state = "not_assessed";
  else if (!anyAccepted) state = "evidence_insufficient";
  else if (crit.length && critMet === crit.length && impMet >= Math.ceil(imp.length * frac)) state = "meets";
  else if (crit.length && critReached >= crit.length - 1) state = "approaching";
  else if (crit.length && critMet >= Math.ceil(crit.length / 2)) state = "developing_capability";
  else state = "building_foundations";

  const name = (ids: RequirementResult[]) => ids.map((r) => r.label).join(", ") || "none";
  const critUnmet = crit.filter((r) => !r.met);
  const explanation: string[] = [];
  explanation.push(`${critMet} of ${crit.length} critical requirements met${critUnmet.length ? `; not yet: ${name(critUnmet)}` : ""}.`);
  explanation.push(`${impMet} of ${imp.length} important requirements met (at least ${Math.ceil(imp.length * frac)} needed for "meets").`);
  if (state === "approaching" && critMet < critReached) explanation.push("Some critical requirements are at the target level but with low confidence; a second independent attempt settles them.");
  const oos = results.filter((r) => !r.in_scope);
  if (oos.length) explanation.push(`${oos.length} requirement${oos.length > 1 ? "s are" : " is"} not yet assessable in Meritly and not counted either way: ${name(oos)}.`);
  if (state === "not_assessed") explanation.push("No assessment evidence yet: nothing here says what you cannot do.");
  if (state === "evidence_insufficient") explanation.push("Your evidence so far is provisional (awaiting review), so it cannot support a readiness state yet.");
  if (pw.status === "pilot") explanation.push("Pilot pathway: requirements and assessments are still being validated.");

  const top = open.find((r) => r.in_scope && r.action.kind !== "none" && r.action.kind !== "review") ?? null;
  const supporting_evidence = [...new Set(results.flatMap((r) => r.evaluation.supporting.map((s) => s.evidence_id)))];
  return {
    pathway: input.pathway, label: pw.label, pathway_status: pw.status, state, state_label: READINESS_LABEL[state], explanation, counts, requirements: results,
    demonstrated: results.filter((r) => r.met).map((r) => r.requirement.competency),
    unmet: results.filter((r) => !r.met).map((r) => ({ competency: r.requirement.competency, gap: r.gap })),
    critical_unmet: critUnmet.map((r) => r.requirement.competency),
    out_of_scope: oos.map((r) => r.requirement.competency),
    supporting_evidence,
    next_action: top ? { competency: top.requirement.competency, label: top.label, action: top.action, reasons: top.priority_reasons } : null,
    claim: PATHWAYS.readiness_rules.claim,
    versions: { pathways: PATHWAYS.version, readiness: PATHWAYS.readiness_rules.version, gaps: GAPS_VERSION, evaluation: EVALUATION_VERSION, proficiency: PROFICIENCY.version, competency_model: COMPETENCY_MODEL_VERSION },
    computed_at: input.ctx.now.toISOString(),
  };
}

export const PATHWAY_IDS = Object.keys(PATHWAYS.pathways);
export type { Level };
