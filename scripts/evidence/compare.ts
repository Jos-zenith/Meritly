/**
 * pnpm evidence:compare — backward-compatibility report: the legacy state derivation vs the evidence
 * engine, for every student in the current store (read-only). Prints level changes per competency,
 * the Data Analyst readiness distribution, and students whose levels went down, with the rule that
 * caused it. Used for the migration impact section of docs/evidence/VALIDATION.md.
 */
import fs from "node:fs";
import path from "node:path";
import { adminRepo } from "@/lib/db";
import { competencyState } from "@/lib/engine/evidence";
import { evaluateCompetency } from "@/lib/evidence/evaluate";
import { evaluatePathway } from "@/lib/evidence/pathway";
import { PROFICIENCY } from "@/lib/evidence/model";

async function main() {
  const repo = adminRepo();
  const now = new Date();
  // Local store only (diagnostic): read profile ids from the store file; all evidence goes through the repo.
  const file = path.join(process.env.LOCAL_DB_DIR || path.join(process.cwd(), ".data"), "db.json");
  if (!fs.existsSync(file)) { console.error("No local store found; this comparison runs on the local store only."); process.exit(2); }
  const profiles = (JSON.parse(fs.readFileSync(file, "utf8")).profiles ?? []) as { id: string; handle: string }[];
  const transitions = new Map<string, number>();
  const states = new Map<string, number>();
  const reasons = new Map<string, number>();
  let students = 0;
  for (const p of profiles) {
    const [ledger, events, subs] = await Promise.all([repo.listEvidence(p.id), repo.listEvidenceEvents(p.id), repo.listSubmissions(p.id)]);
    if (!ledger.some((r) => r.outcome !== "claimed")) continue;
    students++;
    const taskOf = new Map(subs.map((s) => [s.id, s.task_id]));
    const ctx = { now, submissionAssessment: (id: string | null) => (id ? taskOf.get(id) ?? null : null) };
    for (const c of [...new Set(ledger.filter((r) => r.outcome !== "claimed").map((r) => r.competency))]) {
      const old = competencyState(ledger, c, now).level;
      const nu = evaluateCompetency(c, ledger, events, ctx);
      const k = `L${old} -> L${nu.level}`;
      transitions.set(k, (transitions.get(k) ?? 0) + 1);
      if (nu.level < old) { const why = nu.why.replace(/\(.*?\)/g, "").replace(/[0-9a-f-]{36}/g, "").slice(0, 110); reasons.set(why, (reasons.get(why) ?? 0) + 1); }
    }
    const r = evaluatePathway({ pathway: "data_analyst", ledger, events, ctx });
    states.set(r.state, (states.get(r.state) ?? 0) + 1);
  }
  console.log(`students with assessment evidence: ${students} (proficiency ${PROFICIENCY.version})`);
  console.log("\nper-competency level, legacy -> engine:");
  for (const [k, v] of [...transitions].sort()) console.log(`  ${k}: ${v}`);
  console.log("\nreasons for every lower level:");
  for (const [k, v] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${v} × ${k}`);
  console.log("\nData Analyst readiness states:");
  for (const [k, v] of [...states].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
