/**
 * pnpm evidence:validate — static checks of the Persona 06 model:
 *   proficiency definitions, assessment caps vs the assessment registry, pathway requirements vs
 *   the canonical competency model, critical requirements reachable by some assessment.
 * Also prints each pathway's scope (what Meritly can and cannot verify today). Exit 1 on a problem.
 */
import { assessableMax, PATHWAYS, PROFICIENCY, validateEvidenceModel } from "@/lib/evidence/model";

const problems = validateEvidenceModel();
console.log(`proficiency ${PROFICIENCY.version} · pathways ${PATHWAYS.version} · ${PROFICIENCY.assessment_caps.length} assessment cap sets`);
for (const [id, p] of Object.entries(PATHWAYS.pathways)) {
  const inScope = p.requirements.filter((r) => assessableMax(r.competency).level >= r.target_level);
  const out = p.requirements.filter((r) => !inScope.includes(r));
  console.log(`${id.padEnd(14)} ${p.status.padEnd(7)} ${inScope.length}/${p.requirements.length} requirements assessable · not yet: ${out.map((r) => r.competency).join(", ") || "none"}`);
}
if (problems.length) { console.error(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log("\nEvidence model valid.");
