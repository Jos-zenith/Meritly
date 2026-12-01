/**
 * Seeds the demo persona Priya by RUNNING THE REAL ENGINE (no hard-coded scores):
 *  - BCA final year, Tier-3 college, claims SQL/Excel/Python, 8 h/week, target Data Analyst
 *  - T1: a correct query -> graded by the hidden-test harness
 *  - T2: written the way a chat assistant writes it (refund fan-out) -> fails the hidden fan-out test
 *  - T3: her note, scored by the real judge (or recorded as "AI unavailable" without a key)
 *  - AI-output audit: she finds and fixes D1 and D3, misses D2 -> witness shows it
 *  - Roadmap v1 from that evidence; then a T2 RETEST on a new dataset (passes), and the
 *    roadmap re-plans itself with an engine-computed reason
 *  - Viva on the retest (only with an API key; otherwise skipped, never faked)
 *
 * Run: pnpm seed   (uses Supabase when configured, else the local .data store)
 */
import "../lib/env";
import fs from "node:fs";
import path from "node:path";
import { adminRepo, DEMO_HANDLE, DEMO_USER_ID } from "@/lib/db";
import { supabaseConfigured } from "@/lib/db/repo";
import { answerViva, currentRoadmap, recordQuestion, startViva, submitAudit, submitSql, submitT3, vivaContext } from "@/lib/services/actions";
import { streamVivaQuestion, vivaSchedule } from "@/lib/llm/prompts/viva";
import { llmEnabled } from "@/lib/llm/config";
import { T1, T2 } from "@/lib/tasks/catalog";
import { PRIYA_T1, PRIYA_T2, REF_T2_STRETCH } from "@/lib/tasks/quickkart/reference";
import { AI_QUERY } from "@/lib/tasks/audit";
import { t3Facts } from "@/lib/tasks/t3-facts";
import { visibleDataset } from "@/lib/grader/harness";
import { rowsFromClaims } from "@/lib/engine/evidence";
import { claimedCompetencies } from "@/lib/engine/graph";
import { taxonomy } from "@/lib/services/market";
import type { Profile, Submission } from "@/lib/db/types";
import type { SqlGrading } from "@/lib/grader/harness";
import type { AuditGrading, WritingGrading } from "@/lib/services/actions";

const SEED_T1 = 20261101;
const SEED_T2 = 20261102;
const SEED_T2_RETEST = 20261109;

async function resetDemo() {
  if (supabaseConfigured()) {
    const { supabaseAdmin } = await import("@/lib/db/supabase-admin");
    const db = supabaseAdmin();
    for (const t of ["evidence", "viva_sessions", "roadmaps", "submissions"]) await db.from(t).delete().eq("user_id", DEMO_USER_ID);
    await db.from("profiles").delete().eq("id", DEMO_USER_ID);
  } else {
    const f = path.join(process.cwd(), ".data", "db.json");
    if (!fs.existsSync(f)) return;
    const db = JSON.parse(fs.readFileSync(f, "utf8"));
    for (const t of ["evidence", "viva_sessions", "roadmaps", "submissions"]) db[t] = (db[t] ?? []).filter((r: { user_id: string }) => r.user_id !== DEMO_USER_ID);
    db.profiles = (db.profiles ?? []).filter((p: Profile) => p.id !== DEMO_USER_ID);
    fs.writeFileSync(f, JSON.stringify(db));
  }
}

function priyaNote(seed: number): string {
  const f = t3Facts(visibleDataset(seed));
  const top = f.by_category[0];
  const dir = f.net_per_order.pct < 0 ? "fell" : "rose";
  return `Orders went from ${f.orders.sep} to ${f.orders.oct} in October, but net revenue per order ${dir} from ${f.net_per_order.sep} to ${f.net_per_order.oct}. ` +
    `The biggest move was in ${top.category}, where net revenue changed by ${top.delta} (${top.sep} to ${top.oct}). ` +
    `Refunds and discounts are subtracted per order, so more refunds lower revenue even when orders grow. ` +
    `One caveat: I attributed refunds to the month the order was placed, so late refunds could shift October. ` +
    `Next step: review the refunded ${top.category} orders this week and check whether one product drives them.`;
}

async function main() {
  console.log(`[seed] backend: ${supabaseConfigured() ? "Supabase" : "local .data store"}`);
  await resetDemo();
  const repo = adminRepo();
  const now = new Date().toISOString();
  const profile: Profile = {
    id: DEMO_USER_ID, handle: DEMO_HANDLE, display_name: "Priya (demo)", education: "BCA, final year (Tier-3 college)", year: 3,
    interests: ["Data & numbers", "Business"], claimed_skills: ["sql", "excel", "python"], hours_per_week: 8, target_weeks: null,
    target_role: "data_analyst", passport_public: true, is_demo: true, created_at: now,
  };
  await repo.upsertProfile(profile);
  await repo.appendEvidence(DEMO_USER_ID, rowsFromClaims(claimedCompetencies(profile.claimed_skills, taxonomy), now));

  const t1 = await submitSql(repo, DEMO_USER_ID, T1, PRIYA_T1, SEED_T1);
  const g1 = t1.grading as SqlGrading;
  console.log(`[seed] T1: ${g1.passed}/${g1.total} hidden tests`);

  const t2 = await submitSql(repo, DEMO_USER_ID, T2, PRIYA_T2, SEED_T2);
  const g2 = t2.grading as SqlGrading;
  console.log(`[seed] T2: ${g2.passed}/${g2.total} hidden tests; failed: ${g2.tests.filter((t) => t.status === "fail").map((t) => t.id).join(", ")}`);
  console.log(`[seed]     fan-out diagnosis: ${g2.tests.find((t) => t.id === "t2_refund_fanout")?.diagnosis_hint}`);

  const t3: Submission = await submitT3(repo, DEMO_USER_ID, priyaNote(SEED_T2), t2.id, DEMO_USER_ID);
  const g3 = t3.grading as WritingGrading;
  console.log(`[seed] T3: ${g3.status === "graded" ? `${g3.total}/${g3.max} (confidence ${g3.confidence})` : `not scored: ${g3.unavailable_reason}`}`);

  // Audit: Priya marks the NULL-discount line and the WHERE clause (D1, D3) but not the refund join (D2).
  const lines = AI_QUERY.split("\n");
  const lineOf = (needle: string) => lines.findIndex((l) => l.includes(needle)) + 1;
  const d1 = lineOf("SUM(line_value) - discount"), d3 = lineOf("WHERE strftime");
  const fixed = AI_QUERY.replace("SUM(line_value) - discount -", "SUM(line_value) - COALESCE(discount, 0) -").replace("WHERE strftime('%Y-%m', created_at) = '2026-10'", "WHERE strftime('%Y-%m', created_at) = '2026-10' AND status <> 'cancelled'");
  const audit = await submitAudit(repo, DEMO_USER_ID, {
    sql: fixed,
    marks: [d1, d3],
    explanations: { [d1]: "If discount is NULL the whole order's net becomes NULL and SUM skips it, so those orders vanish from revenue.", [d3]: "Cancelled orders are never filtered out, so they are counted as revenue." },
    hints_used: [],
  }, DEMO_USER_ID);
  const ga = audit.grading as AuditGrading;
  console.log(`[seed] Audit: fixed ${ga.defects.filter((d) => d.fixed).map((d) => d.id).join(", ")}; missed ${ga.defects.filter((d) => !d.fixed).map((d) => d.id).join(", ")}; AI-verified: ${ga.ai_verified}`);

  const rm = await currentRoadmap(repo, profile, { persist: true, force: true, sessionId: DEMO_USER_ID });
  console.log(`[seed] Roadmap v1: ${rm.row?.plan.items.length} items over ${new Set(rm.row?.plan.items.map((i) => i.week_start)).size} weeks (${rm.row?.plan.total_hours} h at 8 h/week); phrasing: ${rm.row?.plan.phrasing_source}`);

  // Week-1 retest, as the roadmap asks: refunds pre-aggregated per order (+ the LAG stretch), on a NEW dataset.
  const retest = await submitSql(repo, DEMO_USER_ID, T2, REF_T2_STRETCH, SEED_T2_RETEST);
  const gr = retest.grading as SqlGrading;
  console.log(`[seed] T2 retest: ${gr.passed}/${gr.total} hidden tests; stretch: ${gr.tests.find((t) => t.id === "t2_stretch_mom")?.status}`);

  // The roadmap re-plans itself from the new evidence (reason computed by the engine, not written here).
  const rm2 = await currentRoadmap(repo, profile, { persist: true, sessionId: DEMO_USER_ID });
  console.log(`[seed] Roadmap v2 because: ${rm2.row?.reason}`);

  // Viva on the retest: needs the JUDGE model. Without a key it is not run (and nothing is faked).
  if (llmEnabled()) {
    const answers: Record<string, string> = {
      change_constraint: "My refunds_per_order CTE sums every refund row per order before the join, so partial and repeated refunds still give exactly one row per order. The join to items stays at order grain, so nothing is double-counted; I would only check that refund amounts are positive.",
      predict_output: "items_total is 150 (100 + 50), COALESCE turns the NULL discount into 0, and refunds_per_order returns 40 for the two refund rows, so that order contributes 150 - 0 - 40 = 110 to its category.",
      explain_failure: "The fan-out came from joining refunds at item grain; aggregating refunds per order first removes it.",
    };
    let viva = await startViva(repo, DEMO_USER_ID, retest.id);
    for (let i = 0; i < 3; i++) {
      viva = (await repo.getViva(viva.id))!;
      let raw = "";
      try { for await (const c of streamVivaQuestion(vivaContext(retest), vivaSchedule([])[i], viva.turns.map((t) => t.question), DEMO_USER_ID)) raw += c; } catch { raw = ""; }
      const turn = await recordQuestion(repo, viva, retest, raw || null);
      viva = (await repo.getViva(viva.id))!;
      const r = await answerViva(repo, DEMO_USER_ID, viva, answers[turn.perturbation], DEMO_USER_ID);
      if (r.result) console.log(`[seed] Viva: ${JSON.stringify(r.result)}`);
    }
  } else {
    console.log("[seed] Viva: skipped (no ANTHROPIC_API_KEY): the journey shows it as the next step, not as a result.");
  }

  await currentRoadmap(repo, profile, { persist: true, sessionId: DEMO_USER_ID });
  console.log("[seed] done. 'Try as Priya' now opens this account read-only at /journey.");
}

main().catch((e) => { console.error(e); process.exit(1); });
