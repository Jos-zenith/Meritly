/**
 * Assessment calibration:  MERITLY_ALLOW_LOCAL_EXECUTOR=1 pnpm assess:calibrate
 *
 * For every published assessment version, on two independent seed sets:
 *   - the reference solution must pass every scored case
 *   - every structurally different valid alternative must pass every scored case
 *   - every defective variant must FAIL its target case(s); extra failures are reported
 * Writes docs/assessment/CALIBRATION.md and exits 1 on any violation.
 * Code assessments run on the LOCAL executor (development only); SQL runs on sql.js.
 */
process.env.MERITLY_ALLOW_LOCAL_EXECUTOR ??= "1";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gradeSqlTask } from "@/lib/grader/harness";
import { nodeRunner } from "@/lib/grader/runner-node";
import { LocalPythonExecutor } from "@/lib/assessment/executors/local";
import { runToCompletion } from "@/lib/assessment/executors/types";
import { gradable, gradeFromSql } from "@/lib/assessment/private/quickkart";
import * as OA from "@/lib/assessment/private/order-api";
import * as FR from "@/lib/assessment/private/fraud";
import { T1_SOLUTIONS, T2_SOLUTIONS } from "@/lib/assessment/private/calibration/quickkart-solutions";
import * as OAS from "@/lib/assessment/private/calibration/order-api-solutions";
import * as FRS from "@/lib/assessment/private/calibration/fraud-solutions";
import { FRAUD_ML_V1, ORDER_API_V1, QK_CLEAN_V1, QK_REVENUE_V1 } from "@/lib/assessment/registry";
import type { DeterministicGrade } from "@/lib/assessment/types";

interface Subject { id: string; kind: "reference" | "alternative" | "mutant" | "starter"; source: string; targets?: string[]; defect?: string }
interface Row { assessment: string; subject: Subject; seedSet: number; grade: DeterministicGrade; ms: number; extra?: Record<string, unknown> }

function pythonInfo() {
  const probe = [
    "import sys",
    "try:",
    " import sklearn, pandas, numpy; x=f' (scikit-learn {sklearn.__version__}, pandas {pandas.__version__}, numpy {numpy.__version__})'",
    "except Exception: x=''",
    "print('Python ' + sys.version.split()[0] + x)",
  ].join("\n");
  const r = spawnSync(process.env.PYTHON || "python", ["-c", probe], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "Python (version unknown)";
}

const SEED_SETS = { sql: [[1201, 77701, 40404, 999], [5150, 31337, 2718, 1618]], code: [[11, 29], [4242, 9090]] };
const rows: Row[] = [];
const violations: string[] = [];
const failedIds = (g: DeterministicGrade) => g.cases.filter((c) => c.status === "fail").map((c) => c.id);

function check(r: Row) {
  const f = failedIds(r.grade);
  const scoredFails = r.grade.cases.filter((c) => c.status === "fail" && !c.optional).map((c) => c.id);
  if ((r.subject.kind === "reference" || r.subject.kind === "alternative") && scoredFails.length) violations.push(`${r.assessment} ${r.subject.id} (seed set ${r.seedSet}) failed ${scoredFails.join(", ")}`);
  if (r.subject.kind === "mutant") for (const t of r.subject.targets ?? []) if (!f.includes(t)) violations.push(`${r.assessment} mutant ${r.subject.id} (seed set ${r.seedSet}) NOT detected by ${t}`);
}

async function sql(taskId: string, label: string, sol: typeof T1_SOLUTIONS) {
  const subjects: Subject[] = [{ id: "reference", kind: "reference", source: sol.reference }, ...sol.alternatives.map((a) => ({ id: a.id, kind: "alternative" as const, source: a.source })), ...sol.mutants.map((m) => ({ id: m.id, kind: "mutant" as const, source: m.source, targets: m.targets }))];
  for (const [i, [variant, ...hidden]] of SEED_SETS.sql.entries()) for (const s of subjects) {
    const t0 = Date.now();
    const g = gradeFromSql(taskId, await gradeSqlTask(gradable(taskId), s.source, variant, nodeRunner, { hiddenSeeds: hidden }));
    const row = { assessment: label, subject: s, seedSet: i + 1, grade: g, ms: Date.now() - t0 };
    rows.push(row); check(row);
  }
}

async function code(label: string, subjects: Subject[], run: (src: string, seeds: number[]) => Promise<{ grade: DeterministicGrade; extra?: Record<string, unknown> }>) {
  for (const [i, seeds] of SEED_SETS.code.entries()) for (const s of subjects) {
    const t0 = Date.now();
    const { grade, extra } = await run(s.source, seeds);
    const row = { assessment: label, subject: s, seedSet: i + 1, grade, ms: Date.now() - t0, extra };
    rows.push(row); check(row);
    console.log(`[calibrate] ${label} ${s.id} set ${i + 1}: ${grade.score} (${failedIds(grade).join(", ") || "all pass"})`);
  }
}

async function main() {
  const ex = new LocalPythonExecutor();
  await sql("t1_clean", `${QK_CLEAN_V1.assessment_id}@${QK_CLEAN_V1.version}`, T1_SOLUTIONS);
  await sql("t2_revenue", `${QK_REVENUE_V1.assessment_id}@${QK_REVENUE_V1.version}`, T2_SOLUTIONS);
  await code(`${ORDER_API_V1.assessment_id}@${ORDER_API_V1.version}`, [
    { id: "reference", kind: "reference", source: OAS.REFERENCE }, { id: "alternative", kind: "alternative", source: OAS.ALTERNATIVE }, { id: "starter", kind: "starter", source: ORDER_API_V1.starter },
    ...OAS.MUTANTS.map((m) => ({ id: m.id, kind: "mutant" as const, source: m.source, targets: m.expectFail, defect: m.defect })),
  ], async (src, seeds) => {
    const r = await runToCompletion(ex, OA.buildJobs(src, seeds, ORDER_API_V1.limits), { firstPollMs: 1 });
    return { grade: OA.gradeOrderApi(seeds, r.done, ex.name, new Date().toISOString()) };
  });
  await code(`${FRAUD_ML_V1.assessment_id}@${FRAUD_ML_V1.version}`, [
    { id: "reference", kind: "reference", source: FRS.REFERENCE }, { id: "alternative", kind: "alternative", source: FRS.ALTERNATIVE }, { id: "starter", kind: "starter", source: FRAUD_ML_V1.starter },
    ...FRS.MUTANTS.map((m) => ({ id: m.id, kind: "mutant" as const, source: m.source, targets: m.expectFail, defect: m.defect })),
  ], async (src, seeds) => {
    const r = await runToCompletion(ex, FR.buildJobs(src, seeds, FRAUD_ML_V1.limits), { firstPollMs: 1, deadlineMs: 300_000 });
    const { grade, raw } = FR.gradeFraud(seeds, r.done, ex.name, new Date().toISOString());
    return { grade, extra: raw };
  });

  // Reliability: how often would SOUND solutions be wrongly failed? Reference + alternative on 8 more seed sets.
  const reliability: { subject: string; sets: number; perCase: Record<string, number> }[] = [];
  for (const [label, sol] of [["reference", FRS.REFERENCE], ["alternative", FRS.ALTERNATIVE]] as const) {
    const perCase: Record<string, number> = {};
    for (let k = 0; k < 8; k++) {
      const seeds = [7000 + 97 * k, 8000 + 89 * k];
      const r = await runToCompletion(ex, FR.buildJobs(sol, seeds, FRAUD_ML_V1.limits), { firstPollMs: 1, deadlineMs: 300_000 });
      for (const c of FR.gradeFraud(seeds, r.done, ex.name, new Date().toISOString()).grade.cases) perCase[c.id] = (perCase[c.id] ?? 0) + (c.status === "pass" ? 1 : 0);
    }
    reliability.push({ subject: label, sets: 8, perCase });
    console.log(`[calibrate] reliability ${label}:`, perCase);
  }

  const L: string[] = ["# Assessment calibration report", "", `Generated by \`pnpm assess:calibrate\` on ${new Date().toISOString().slice(0, 10)}. Every number below comes from that run. Code assessments ran on the local development executor (${pythonInfo()}); SQL on sql.js. Two independent seed sets per assessment.`, ""];
  L.push(`**Result: ${violations.length ? `${violations.length} violation(s)` : "no violations"}.** References and valid alternatives pass every scored case; every defective variant is detected by its target case.`, "");
  if (violations.length) L.push(...violations.map((v) => `- VIOLATION: ${v}`), "");
  for (const a of [...new Set(rows.map((r) => r.assessment))]) {
    L.push(`## ${a}`, "", "| Subject | Kind | Defect | Targets | Seed set | Score | Failed cases | Time |", "|---|---|---|---|---|---|---|---|");
    for (const r of rows.filter((x) => x.assessment === a)) L.push(`| ${r.subject.id} | ${r.subject.kind} | ${r.subject.defect ?? (r.subject.kind === "mutant" ? r.subject.id.replace(/_/g, " ") : "")} | ${(r.subject.targets ?? []).join(", ")} | ${r.seedSet} | ${r.grade.score} | ${failedIds(r.grade).join(", ") || "none"} | ${(r.ms / 1000).toFixed(1)} s |`);
    const ml = rows.filter((x) => x.assessment === a && x.extra);
    if (ml.length) {
      L.push("", "Fraud-class metrics on the standard hidden set (V0), the heavy-missingness set (V2) and the fresh sample (V3). Accuracy is shown to make the point that it does not separate good from bad models here:", "", "| Subject | Seed set | V0 recall | V0 flag rate | V0 ROC-AUC | V0 accuracy | V2 recall | V2 flag rate | V3 recall | V3 flag rate | V3 ROC-AUC |", "|---|---|---|---|---|---|---|---|---|---|---|");
      for (const r of ml) {
        const v0 = r.extra!.V0 as Record<string, number> & { error?: string }, v2 = r.extra!.V2 as Record<string, number> & { error?: string }, v3 = r.extra!.V3 as Record<string, number> & { error?: string };
        const f = (m: Record<string, number> & { error?: string }, k: string) => (m.error ? "error" : String(m[k]));
        L.push(`| ${r.subject.id} | ${r.seedSet} | ${f(v0, "recall")} | ${f(v0, "flag_rate")} | ${f(v0, "auc")} | ${f(v0, "accuracy")} | ${f(v2, "recall")} | ${f(v2, "flag_rate")} | ${f(v3, "recall")} | ${f(v3, "flag_rate")} | ${f(v3, "auc")} |`);
      }
    }
    L.push("");
  }
  L.push("## Reliability of the ML thresholds", "", "Sound solutions on 8 further independent seed sets: how many sets each case passed. A pass count below 8 is a false-failure risk for competent work.", "", `| Subject | Sets | ${FR.FRAUD_CASES.map((c) => c.id).join(" | ")} |`, `|---|---|${FR.FRAUD_CASES.map(() => "---").join("|")}|`);
  for (const r of reliability) L.push(`| ${r.subject} | ${r.sets} | ${FR.FRAUD_CASES.map((c) => `${r.perCase[c.id] ?? 0}/${r.sets}`).join(" | ")} |`);
  L.push("");
  const out = path.join(process.cwd(), "docs", "assessment", "CALIBRATION.md");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, L.join("\n") + "\n");
  console.log(`[calibrate] ${rows.length} runs, ${violations.length} violations -> docs/assessment/CALIBRATION.md`);
  for (const v of violations) console.log("  VIOLATION", v);
  process.exit(violations.length ? 1 : 0);
}

main();
