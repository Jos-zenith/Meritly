/**
 * Passport claims (claims@1). A claim is a competency at a level, supported by accepted evidence,
 * computed on the server from the ledger + events + rule versions. Nothing on the client can mark a
 * claim verified.
 *
 *   claim_id      sha256(user, competency, level, sorted supporting evidence ids, rule versions):
 *                 changes when the supporting evidence or the rules change, so a stale screenshot
 *                 no longer verifies
 *   public view   competency, level and its meaning, confidence, which assessments (and versions)
 *                 established it and when, scope limits. Never submissions, hidden tests, reference
 *                 solutions, prompts or internal reasons.
 *   revocation    revoked / superseded / obsolete evidence stops supporting the claim immediately;
 *                 the owner sees withdrawn claims in history, the public view only sees current claims
 */
import crypto from "node:crypto";
import { ASSESSMENTS } from "@/lib/assessment/registry";
import { T1, T2, T3 } from "@/lib/tasks/catalog";
import type { CompetencyEvaluation } from "./evaluate";
import { capEntry, EVALUATION_VERSION, PROFICIENCY } from "./model";

export const CLAIMS_VERSION = "claims@1";

export interface PublicEvidence { assessment: string; assessment_title: string; assessment_version: string | null; difficulty: string | null; method: string; date: string }
export interface Claim {
  claim_id: string;
  competency: string;
  label: string;
  level: number;
  level_name: string;
  level_meaning: string;
  behaviour: string;
  confidence: string;
  verification: "hidden_tests" | "hidden_tests_and_reviewed_viva" | "reviewed_rubric";
  evidence: PublicEvidence[];
  limitations: string[];
  issued_basis: { evaluation: string; proficiency: string; claims: string };
  latest_evidence_at: string;
}

const title = (id: string | null) => {
  if (!id) return "Assessment";
  if (id === "da.quickkart.clean" || id === T1.id) return T1.title;
  if (id === "da.quickkart.revenue" || id === T2.id) return T2.title;
  if (id === "t3_explain" || id === T3.id) return T3.title;
  return ASSESSMENTS.find((a) => a.assessment_id === id)?.title ?? id;
};

export function claimId(userId: string, ev: CompetencyEvaluation): string {
  const ids = ev.supporting.map((s) => s.evidence_id).sort().join(",");
  return crypto.createHash("sha256").update([userId, ev.competency, ev.level, ids, ev.versions.evaluation, ev.versions.proficiency, CLAIMS_VERSION].join("|")).digest("hex").slice(0, 20);
}

/** Claims for every competency with a currently supported level. */
export function buildClaims(userId: string, evaluations: CompetencyEvaluation[]): Claim[] {
  return evaluations.filter((e) => e.level > 0 && e.status === "demonstrated").map((e) => {
    const def = PROFICIENCY.competencies[e.competency];
    const evidence: PublicEvidence[] = e.supporting.map((s) => ({
      assessment: s.assessment ?? s.source_kind, assessment_title: s.source_kind === "viva" ? "Technical viva (reviewed)" : title(s.assessment), assessment_version: s.assessment_version,
      difficulty: capEntry(s.assessment)?.difficulty ?? null,
      method: s.source_kind === "viva" ? "Oral defence of the same submission, AI-scored and human-reviewed" : s.source_kind === "writing" ? "Rubric-scored writing, human-reviewed" : "Hidden tests on unseen data, graded by code",
      date: s.assessed_at.slice(0, 10),
    }));
    const limitations: string[] = [];
    if (e.assessable_max < 3 && e.level === e.assessable_max) limitations.push(`Meritly's current assessments can evidence at most L${e.assessable_max} for this competency.`);
    if (e.confidence === "low") limitations.push(e.confidence_reasons.join(" "));
    if (e.reassessment_suggested) limitations.push("Evidence is old enough that a reassessment is suggested.");
    const verification: Claim["verification"] = e.level === 3 ? "hidden_tests_and_reviewed_viva" : e.supporting.every((s) => s.source_kind === "writing") ? "reviewed_rubric" : "hidden_tests";
    return {
      claim_id: claimId(userId, e), competency: e.competency, label: e.label, level: e.level,
      level_name: PROFICIENCY.levels[String(e.level)].name, level_meaning: PROFICIENCY.levels[String(e.level)].meaning,
      behaviour: def?.levels[String(e.level) as "1" | "2" | "3"] ?? "", confidence: e.confidence ?? "low", verification, evidence, limitations,
      issued_basis: { evaluation: EVALUATION_VERSION, proficiency: PROFICIENCY.version, claims: CLAIMS_VERSION },
      latest_evidence_at: e.supporting.map((s) => s.assessed_at).sort().at(-1) ?? "",
    };
  }).sort((a, b) => b.level - a.level || a.label.localeCompare(b.label));
}

/** Withdrawn evidence (for the owner's history): revoked / superseded / obsolete rows with reasons. */
export function withdrawn(evaluations: CompetencyEvaluation[]) {
  return evaluations.flatMap((e) => e.excluded.map((x) => ({ competency: e.competency, label: e.label, status: x.status, reason: x.reason, assessed_at: x.assessed_at, evidence_id: x.evidence_id })));
}
