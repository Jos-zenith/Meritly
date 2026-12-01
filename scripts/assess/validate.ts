/**
 * Static validation of every assessment version:  pnpm assess:validate
 *   - grading rules: weights sum to 1, every dimension has scored cases, every case's dimension exists
 *   - every competency a version claims is tested by at least one case, and every case
 *     competency is declared by the version (no claiming competencies an assessment does not test)
 *   - every competency id exists in the canonical model (data/competency/model.json)
 *   - every published code version has an executor suite and a language
 * Exits 1 on any problem.
 */
import fs from "node:fs";
import { ASSESSMENTS } from "@/lib/assessment/registry";
import { validateRules } from "@/lib/assessment/grading";
import { caseMetas } from "@/lib/assessment/private/quickkart";
import { ORDER_API_CASES } from "@/lib/assessment/private/order-api";
import { FRAUD_CASES } from "@/lib/assessment/private/fraud";
import type { CaseMeta } from "@/lib/assessment/types";

const model = JSON.parse(fs.readFileSync("data/competency/model.json", "utf8")) as { competencies: { id: string; sub_competencies?: { id: string }[] }[] };
const known = new Set(model.competencies.flatMap((c) => [c.id, ...(c.sub_competencies ?? []).map((s) => s.id)]));

const CASES: Record<string, CaseMeta[]> = {
  "da.quickkart.clean": caseMetas("t1_clean"),
  "da.quickkart.revenue": caseMetas("t2_revenue"),
  "be.order_api": ORDER_API_CASES,
  "ml.fraud_imbalanced": FRAUD_CASES,
};

const problems: string[] = [];
for (const v of ASSESSMENTS) {
  const id = `${v.assessment_id}@${v.version}`;
  const cases = CASES[v.assessment_id];
  if (!cases) { problems.push(`${id}: no hidden suite registered`); continue; }
  for (const p of validateRules(v.grading, cases)) problems.push(`${id}: ${p}`);
  // Optional (stretch) cases may test a competency: it is evidenced only when attempted, else "not assessed".
  const tested = new Set(cases.flatMap((c) => c.competencies));
  for (const c of v.competencies) if (!tested.has(c)) problems.push(`${id}: claims competency ${c} but no case tests it`);
  for (const c of cases.flatMap((x) => x.competencies)) if (!v.competencies.includes(c)) problems.push(`${id}: case competency ${c} is not declared by the version`);
  for (const c of v.competencies) if (!known.has(c)) problems.push(`${id}: competency ${c} is not in data/competency/model.json`);
  if (v.kind === "code" && (!v.language?.judge0_language_id || !v.language.judge0_instance)) problems.push(`${id}: code assessment without a Judge0 language`);
  const ids = cases.map((c) => c.id);
  if (new Set(ids).size !== ids.length) problems.push(`${id}: duplicate case ids`);
  for (const c of cases) if (!c.checks || !c.on_fail) problems.push(`${id}: case ${c.id} lacks student-safe checks/on_fail text`);
  console.log(`${id.padEnd(32)} ${String(cases.length).padStart(2)} cases  ${v.grading.dimensions.length} dimensions  ${v.competencies.length} competencies  ${v.validity}`);
}
if (problems.length) { console.error(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log("\nAll assessment versions valid.");
