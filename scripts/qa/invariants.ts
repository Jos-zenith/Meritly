/**
 * pnpm qa:invariants — Persona 08 data-integrity check over every student in the local store
 * (read-only). Uses the engine's own contracts (Persona 06) and reports violations of:
 *
 *   I1  every assessed evidence row cites a submission that exists and belongs to the same student
 *   I2  self-reported claims (source_kind "claim") are level 0 and cite no submission
 *   I3  no duplicate evidence for the same submission × competency × source kind
 *   I4  every assessed evidence row names a competency defined in the proficiency model (claims: a taxonomy skill)
 *   I5  every Passport claim is backed by accepted supporting evidence present in the ledger
 *   I6  no claim (or evaluated level) above the assessment cap of the evidence supporting it
 *   I7  no L3 without an accepted (reviewed) viva in its support
 *   I8  every readiness result names its pathway, a known state and the rule versions used
 *   I9  no orphaned records (submissions, attempts, vivas, evidence, roadmaps without a profile;
 *       vivas without their submission)
 *   I10 a competency's level never exceeds what its own supporting evidence can carry
 *
 * Exit 1 on any violation. Diagnostic: local store only.
 */
import fs from "node:fs";
import path from "node:path";
import { adminRepo } from "@/lib/db";
import { studentEvidence } from "@/lib/evidence/service";
import { capFor, PROFICIENCY } from "@/lib/evidence/model";
import { taxonomy } from "@/lib/services/market";

type Row = Record<string, unknown> & { id: string; user_id: string };

async function main() {
  const file = path.join(process.env.LOCAL_DB_DIR || path.join(process.cwd(), ".data"), "db.json");
  if (!fs.existsSync(file)) { console.error("No local store found; invariants run on the local store only."); process.exit(2); }
  const db = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Row[]>;
  const repo = adminRepo();
  const violations: string[] = [];
  const v = (rule: string, msg: string) => violations.push(`${rule} ${msg}`);
  const profiles = new Set(db.profiles.map((p) => p.id));
  const subOwner = new Map(db.submissions.map((s) => [s.id, s.user_id]));
  const known = new Set(Object.keys(PROFICIENCY.competencies));
  const skills = new Set(taxonomy.skills.map((s) => s.id));

  // I9 orphans
  for (const t of ["submissions", "attempts", "viva_sessions", "evidence", "roadmaps", "evidence_events", "passport_shares", "ai_evaluations"]) {
    for (const r of db[t] ?? []) if (r.user_id && !profiles.has(r.user_id)) v("I9", `${t}/${r.id}: user ${String(r.user_id).slice(0, 8)}… has no profile`);
  }
  for (const vs of db.viva_sessions ?? []) if (vs.submission_id && !subOwner.has(vs.submission_id as string)) v("I9", `viva_sessions/${vs.id}: submission missing`);

  // I1–I4 on the raw ledger
  const seen = new Set<string>();
  for (const e of db.evidence ?? []) {
    const kind = e.source_kind as string, sub = e.source_submission as string | null;
    if (kind === "claim") {
      // self-reported claims name taxonomy skills (display only), not competencies
      if (!skills.has(e.competency as string) && !known.has(e.competency as string)) v("I4", `evidence/${e.id}: unknown claimed skill ${e.competency}`);
      if ((e.level as number) !== 0 || sub) v("I2", `evidence/${e.id}: claim at L${e.level} citing ${sub}`);
      continue;
    }
    if (!known.has(e.competency as string)) v("I4", `evidence/${e.id}: unknown competency ${e.competency}`);
    if (!sub || subOwner.get(sub) !== e.user_id) v("I1", `evidence/${e.id} (${kind}): submission ${sub ? (subOwner.has(sub) ? "belongs to another student" : "missing") : "absent"}`);
    const key = `${sub}|${e.competency}|${kind}`;
    if (seen.has(key)) v("I3", `evidence/${e.id}: duplicate of ${key}`);
    seen.add(key);
  }

  // I5–I8, I10 through the engine
  let students = 0, claims = 0;
  const states = new Map<string, number>();
  for (const p of db.profiles) {
    const profile = await repo.getProfile(p.id);
    if (!profile) continue;
    const ev = await studentEvidence(repo, profile, (profile.target_role as string) ?? "data_analyst");
    students++;
    const accepted = new Set(ev.ledger.map((r) => r.id));
    for (const c of ev.claims) {
      claims++;
      const evaluation = ev.evaluations.find((x) => x.competency === c.competency)!;
      if (!evaluation.supporting.length) v("I5", `${p.handle}: claim ${c.claim_id} (${c.competency}) has no supporting evidence`);
      for (const s of evaluation.supporting) {
        if (!accepted.has(s.evidence_id)) v("I5", `${p.handle}: claim ${c.claim_id} cites evidence ${s.evidence_id} not in the ledger`);
        if (s.status !== "accepted") v("I5", `${p.handle}: claim ${c.claim_id} supported by ${s.status} evidence`);
      }
      if (c.level === 3 && !evaluation.supporting.some((s) => s.source_kind === "viva")) v("I7", `${p.handle}: L3 claim ${c.competency} without a viva`);
    }
    for (const e of ev.evaluations) {
      const carry = Math.max(0, ...e.supporting.map((s) => s.effective_level));
      if (e.level > carry && e.level > 0) v("I10", `${p.handle}: ${e.competency} at L${e.level} but support carries L${carry}`);
      for (const s of e.supporting) {
        if (s.source_kind !== "viva" && s.assessment && s.effective_level > capFor(s.assessment, e.competency)) v("I6", `${p.handle}: ${e.competency} via ${s.assessment} at L${s.effective_level} > cap ${capFor(s.assessment, e.competency)}`);
      }
    }
    const r = ev.pathway;
    if (!r.pathway || !r.state || !r.requirements.length) v("I8", `${p.handle}: readiness without pathway/state/requirements`);
    const versions = r.requirements[0]?.evaluation.versions;
    if (!versions?.evaluation || !versions.proficiency || !versions.lifecycle) v("I8", `${p.handle}: readiness without rule versions`);
    states.set(r.state, (states.get(r.state) ?? 0) + 1);
  }

  console.log(`students ${students} · evidence rows ${db.evidence?.length ?? 0} · submissions ${db.submissions?.length ?? 0} · claims ${claims}`);
  console.log(`readiness states: ${[...states].map(([s, n]) => `${s} ${n}`).join(", ")}`);
  if (!violations.length) { console.log("invariants I1–I10: no violations"); return; }
  const byRule = new Map<string, number>();
  for (const x of violations) byRule.set(x.split(" ")[0], (byRule.get(x.split(" ")[0]) ?? 0) + 1);
  console.log(`VIOLATIONS: ${[...byRule].map(([r, n]) => `${r} ${n}`).join(", ")}`);
  for (const x of violations.slice(0, 40)) console.log("  " + x);
  process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
