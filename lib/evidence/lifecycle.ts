/**
 * Evidence lifecycle (evidence@1).
 *
 *   generated   a row is appended to the ledger by a grader / viva / rubric (immutable)
 *   validated   its source is classified by rule (below)
 *   accepted    may support a level            provisional / under_review: shown, never counted
 *   superseded / revoked / rejected / obsolete: kept for history, never counted
 *
 * The ledger stays append-only. Status changes are themselves append-only EVENTS (evidence_events);
 * the current status of a row is a pure function of the row, its events and the rule version, so
 * it can be recomputed and audited at any time.
 */
import type { EvidenceRow } from "@/lib/engine/types";
import { isObsoleteVersion, PROFICIENCY } from "./model";

export const LIFECYCLE_VERSION = "evidence@1";

export type EventType = "accepted" | "rejected" | "revoked" | "superseded" | "reinstated";
export interface EvidenceEvent {
  id: string;
  evidence_id: string;
  user_id: string;
  event: EventType;
  reason: string;
  /** "system", "reviewer:<name>" or "operator:<name>" */
  actor: string;
  rule_version: string;
  superseded_by: string | null;
  created_at: string;
}

export type EvidenceStatus = "accepted" | "provisional" | "under_review" | "context" | "badge" | "rejected" | "revoked" | "superseded" | "obsolete";

export interface ClassifiedEvidence {
  row: EvidenceRow;
  status: EvidenceStatus;
  /** may support a level (accepted only) */
  counts: boolean;
  source: "deterministic_assessment" | "ai_assessed" | "badge" | "self_declared";
  reason: string;
  history: EvidenceEvent[];
}

const SOURCE = (k: string) => PROFICIENCY.evidence_sources[k] ?? { kind: "self_declared" as const, authoritative: false, validation: "unknown source" };

/** Base status from the source type, before any event. */
function baseStatus(r: EvidenceRow): { status: EvidenceStatus; reason: string } {
  const src = SOURCE(r.source_kind);
  if (src.kind === "self_declared" || r.outcome === "claimed") return { status: "context", reason: "Self-declared skill: context only, never evidence." };
  if (src.kind === "badge" || r.outcome === "verified") return { status: "badge", reason: "Audit badge: shown separately, never a level." };
  if (src.kind === "ai_assessed") return { status: "provisional", reason: `${r.source_kind === "viva" ? "Viva" : "AI-rubric"} result: provisional until a reviewer accepts it.` };
  if (r.confidence === "low") return { status: "under_review", reason: "Recorded with low confidence: held for review." };
  return { status: "accepted", reason: "Deterministic assessment outcome from a server-graded attempt." };
}

export function classify(r: EvidenceRow, events: EvidenceEvent[]): ClassifiedEvidence {
  const history = events.filter((e) => e.evidence_id === r.id).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const src = SOURCE(r.source_kind).kind;
  let { status, reason } = baseStatus(r);
  for (const e of history) {
    if (e.event === "revoked") { status = "revoked"; reason = `Revoked: ${e.reason}`; }
    else if (e.event === "rejected") { status = "rejected"; reason = `Rejected on review: ${e.reason}`; }
    else if (e.event === "superseded") { status = "superseded"; reason = `Superseded${e.superseded_by ? ` by ${e.superseded_by}` : ""}: ${e.reason}`; }
    else if (e.event === "accepted" && (status === "provisional" || status === "under_review")) { status = "accepted"; reason = `Accepted on review by ${e.actor}: ${e.reason}`; }
    else if (e.event === "reinstated") { ({ status, reason } = baseStatus(r)); reason = `Reinstated: ${e.reason}. ${reason}`; }
  }
  const prov = (r.provenance ?? {}) as { assessment_id?: string; assessment_version?: string };
  if (status === "accepted" && isObsoleteVersion(prov.assessment_id, prov.assessment_version)) {
    status = "obsolete";
    reason = `Assessment ${prov.assessment_id}@${prov.assessment_version} no longer satisfies current evidence requirements: ${(PROFICIENCY.obsolete_versions ?? []).find((o) => o.version === `${prov.assessment_id}@${prov.assessment_version}`)?.reason ?? ""}`;
  }
  return { row: r, status, counts: status === "accepted", source: src, reason, history };
}

/** Rows that are byte-for-byte the same claim (same competency, source, level, outcome): keep the first. */
export function dedupe(rows: EvidenceRow[]): EvidenceRow[] {
  const seen = new Set<string>();
  return [...rows].sort((a, b) => a.assessed_at.localeCompare(b.assessed_at) || a.id.localeCompare(b.id)).filter((r) => {
    if (!r.source_submission) return true;
    const k = [r.competency, r.source_submission, r.source_kind, r.level, r.outcome].join("|");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
