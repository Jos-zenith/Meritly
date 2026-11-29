/**
 * Seeds the demo persona Priya by RUNNING THE REAL ENGINE (no hard-coded scores):
 *  - BCA final year, Tier-3 college, claims SQL/Excel/Python, 8 h/week, target Data Analyst
 *  - T1: a correct query -> graded by the hidden-test harness
 *  - T2: written the way a chat assistant writes it (refund fan-out) -> fails the hidden fan-out test
 *  - T3: her note, scored by the real judge (or recorded as "AI unavailable" without a key)
 *  - AI-output audit: she finds and fixes D1 and D3, misses D2 -> witness shows it
 *  - Roadmap: scheduled from the resulting evidence
 *
 * Run: pnpm seed   (uses Supabase when configured, else the local .data store)
 */
import "./env";
import fs from "node:fs";
import path from "node:path";
import { adminRepo, DEMO_HANDLE, DEMO_USER_ID } from "@/lib/db";
import { supabaseConfigured } from "@/lib/db/repo";
import { currentRoadmap, submitAudit, submitSql, submitT3 } from "@/lib/services/actions";
import { T1, T2 } from "@/lib/tasks/catalog";
import { PRIYA_T1, PRIYA_T2 } from "@/lib/tasks/quickkart/reference";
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
  console.log(`[seed] Roadmap: ${rm.row?.plan.items.length} items over ${new Set(rm.row?.plan.items.map((i) => i.week_start)).size} weeks (${rm.row?.plan.total_hours} h at 8 h/week); phrasing: ${rm.row?.plan.phrasing_source}`);
  console.log("[seed] done. 'Try as Priya' now opens this account read-only.");
}

main().catch((e) => { console.error(e); process.exit(1); });
