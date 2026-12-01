/**
 * Evidence review and operations (service role; uses the app's server configuration).
 *
 *   pnpm evidence:review list <handle>
 *       every evidence row of a student with its current status and reason (pending first)
 *   pnpm evidence:review accept|reject <handle> <evidence_id> <reviewer> "<reason>"
 *       review provisional evidence (viva / AI rubric) or evidence held for review
 *   pnpm evidence:review revoke|reinstate <handle> <evidence_id> <operator> "<reason>"
 *       withdraw evidence (grading defect, misconduct finding) or undo a withdrawal
 *   pnpm evidence:review supersede <handle> <evidence_id> <operator> <new_evidence_id> "<reason>"
 *
 * Events are append-only and carry the actor and rule version; nothing is edited or deleted.
 * Every Passport claim and readiness result is recomputed from them on the next request.
 */
import { adminRepo } from "@/lib/db";
import { classify, LIFECYCLE_VERSION, type EventType } from "@/lib/evidence/lifecycle";
import { competencyLabel } from "@/lib/evidence/model";

const KINDS: Record<string, { event: EventType; role: "reviewer" | "operator" }> = {
  accept: { event: "accepted", role: "reviewer" }, reject: { event: "rejected", role: "reviewer" },
  revoke: { event: "revoked", role: "operator" }, reinstate: { event: "reinstated", role: "operator" }, supersede: { event: "superseded", role: "operator" },
};

async function main() {
  const [cmd, handle, ...rest] = process.argv.slice(2);
  const repo = adminRepo();
  const p = handle ? await repo.getProfileByHandle(handle) : null;
  if (!p) { console.error("usage: list <handle> | accept|reject|revoke|reinstate <handle> <evidence_id> <name> \"<reason>\" | supersede <handle> <evidence_id> <name> <new_evidence_id> \"<reason>\""); process.exit(2); }
  const [ledger, events] = await Promise.all([repo.listEvidence(p.id), repo.listEvidenceEvents(p.id)]);
  if (cmd === "list") {
    const pending = (s: string) => Number(s === "provisional" || s === "under_review");
    const rows = ledger.map((r) => ({ r, c: classify(r, events) })).filter((x) => x.c.status !== "context").sort((x, y) => pending(y.c.status) - pending(x.c.status) || x.r.assessed_at.localeCompare(y.r.assessed_at));
    for (const { r, c } of rows) console.log(`${r.id}  ${c.status.padEnd(12)} L${r.level} ${r.outcome.padEnd(7)} ${r.source_kind.padEnd(7)} ${competencyLabel(r.competency).padEnd(32)} ${r.assessed_at.slice(0, 10)}  ${c.reason}`);
    return;
  }
  const k = KINDS[cmd];
  const [evidenceId, name, third, fourth] = rest;
  const supersededBy = cmd === "supersede" ? third : null;
  const reason = (cmd === "supersede" ? fourth : third)?.trim();
  if (!k || !evidenceId || !name || !reason || reason.length < 3) { console.error("A command, evidence id, your name and a reason (shown in the student's history) are required."); process.exit(2); }
  if (!ledger.some((r) => r.id === evidenceId)) { console.error(`evidence ${evidenceId} does not belong to ${handle}`); process.exit(1); }
  if (supersededBy && !ledger.some((r) => r.id === supersededBy)) { console.error(`replacement evidence ${supersededBy} does not belong to ${handle}`); process.exit(1); }
  const e = await repo.appendEvidenceEvent({ evidence_id: evidenceId, user_id: p.id, event: k.event, reason, actor: `${k.role}:${name}`, rule_version: LIFECYCLE_VERSION, superseded_by: supersededBy });
  console.log(`recorded ${e.event} on ${evidenceId} by ${e.actor} (${e.id})`);
}

main().catch((e) => { console.error(e); process.exit(1); });
