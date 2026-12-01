/**
 * Home dashboard view-model (Persona 07). PRESENTATION ONLY: every decision (levels, gaps,
 * readiness, next action, claims) comes from the evidence engine (lib/evidence, Persona 06) and
 * stored records. This module only selects and phrases what to show, so it can be unit-tested and
 * never invents progress.
 */
import type { PathwayResult } from "@/lib/evidence/pathway";
import type { Claim } from "@/lib/evidence/passport";
import type { CompetencyEvaluation } from "@/lib/evidence/evaluate";

export interface SubmissionLite { id: string; task_id: string; kind: string; created_at: string; grading: unknown }
export interface VivaLite { id: string; submission_id: string; turns: { answer: string | null }[]; result: unknown; created_at: string }
export interface RoadmapItemLite { id: string; title: string; href: string | null; status: "done" | "in_progress" | "todo" | "unverified"; kind: string; week: number }

export interface DashboardInput {
  readiness: PathwayResult;
  claims: Claim[];
  evaluations: CompetencyEvaluation[];
  submissions: SubmissionLite[];
  vivas: VivaLite[];
  roadmap: RoadmapItemLite[] | null;
  passport: { public: boolean; handle: string };
  titleOf: (taskId: string) => string;
}

export type ActivityState = "no_activity" | "active";

export interface Dashboard {
  activity: ActivityState;
  intro: string;
  recent: { id: string; title: string; date: string; href: string; outcome: string; tone: "teal" | "orange" | "amber" | "purple" | "stale" }[];
  demonstrated: { label: string; level: number; level_name: string; confidence: string }[];
  pending_review: string[];
  not_yet: string[];
  gaps: { competency: string; label: string; gap: string; now: number; target: number; criticality: string }[];
  roadmap: { next: RoadmapItemLite[]; done: number; total: number } | null;
  viva: { state: "none" | "available" | "in_progress" | "completed"; href: string | null; text: string };
  passport: { text: string; href: string; claims: number; public: boolean };
}

function outcomeOf(s: SubmissionLite): { outcome: string; tone: Dashboard["recent"][number]["tone"] } {
  const g = s.grading as { kind?: string; passed?: number; total?: number; status?: string; assessment?: { score: number; passed: boolean }; ai_verified?: boolean; defects?: { fixed: boolean }[] } | null;
  if (!g) return { outcome: "Not graded yet", tone: "stale" };
  if (g.kind === "sql") return { outcome: `${g.passed}/${g.total} hidden tests passed`, tone: g.passed === g.total ? "teal" : "orange" };
  if (g.kind === "code" && g.assessment) return { outcome: `${g.assessment.score}/100 on hidden checks`, tone: g.assessment.passed ? "teal" : "orange" };
  if (g.kind === "writing") return { outcome: g.status === "graded" ? "AI-scored; counts after review" : "Saved; not scored yet", tone: "purple" };
  if (g.kind === "audit") return { outcome: `${(g.defects ?? []).filter((d) => d.fixed).length}/3 planted defects fixed`, tone: g.ai_verified ? "teal" : "amber" };
  return { outcome: "Completed", tone: "stale" };
}

export function dashboardModel(i: DashboardInput): Dashboard {
  const graded = i.submissions.filter((s) => s.grading && s.kind !== "taste").sort((a, b) => b.created_at.localeCompare(a.created_at));
  const activity: ActivityState = graded.length ? "active" : "no_activity";
  const r = i.readiness;

  const recent = graded.slice(0, 4).map((s) => ({ id: s.id, title: i.titleOf(s.task_id), date: s.created_at, href: `/results/${s.id}`, ...outcomeOf(s) }));
  const demonstrated = i.claims.slice(0, 6).map((c) => ({ label: c.label, level: c.level, level_name: c.level_name, confidence: c.confidence }));
  const pending_review = i.evaluations.filter((e) => e.pending.length > 0).map((e) => e.label);
  const not_yet = r.requirements.filter((q) => q.gap === "attempted_not_demonstrated").map((q) => q.label);
  const gaps = r.requirements
    .filter((q) => q.priority_rank !== null && q.in_scope && q.gap !== "pending_review")
    .sort((a, b) => (a.priority_rank ?? 99) - (b.priority_rank ?? 99))
    .slice(0, 3)
    .map((q) => ({ competency: q.requirement.competency, label: q.label, gap: q.gap, now: q.evaluation.level, target: q.requirement.target_level, criticality: q.requirement.criticality }));

  // Viva: in progress > completed > available (a passing SQL submission exists) > none.
  const open = i.vivas.filter((v) => !v.result && v.turns.length > 0).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const done = i.vivas.filter((v) => v.result).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const defendable = graded.find((s) => s.kind === "sql" || s.kind === "project");
  let viva: Dashboard["viva"];
  if (open) viva = { state: "in_progress", href: `/viva/${open.submission_id}?v=${open.id}`, text: `Viva in progress: ${open.turns.filter((t) => t.answer).length} answer${open.turns.filter((t) => t.answer).length === 1 ? "" : "s"} given. Pick up where you left off.` };
  else if (done) {
    const res = done.result as { passed?: boolean; unavailable?: boolean; needs_review?: boolean };
    viva = { state: "completed", href: `/viva/${done.submission_id}?v=${done.id}`, text: res.unavailable ? "Last viva could not be scored (AI unavailable). Nothing changed." : res.passed ? "Last viva passed. It counts towards L3 once a reviewer accepts it." : res.needs_review ? "Last viva is held for review. Nothing changed yet." : "Last viva did not reach the pass mark. Nothing changed; you can defend again." };
  } else if (defendable) viva = { state: "available", href: `/viva/${defendable.id}`, text: "You can defend a graded SQL submission in a short viva about your own query." };
  else viva = { state: "none", href: null, text: "A viva becomes available after you submit a graded SQL task." };

  const roadmap = i.roadmap ? { next: i.roadmap.filter((x) => x.status !== "done").slice(0, 2), done: i.roadmap.filter((x) => x.status === "done").length, total: i.roadmap.length } : null;

  const intro = activity === "no_activity"
    ? "You haven't taken an assessment yet, so Meritly holds no evidence about you. That says nothing about what you can or can't do: the first assessment starts the picture."
    : `${r.counts.critical.met} of ${r.counts.critical.in_scope} critical and ${r.counts.important.met} of ${r.counts.important.in_scope} important requirements for ${r.label} are met by accepted evidence.`;

  return {
    activity, intro, recent, demonstrated, pending_review, not_yet, gaps, roadmap, viva,
    passport: { public: i.passport.public, claims: i.claims.length, href: `/passport/${i.passport.handle}`, text: i.passport.public ? `Shared publicly with ${i.claims.length} verified claim${i.claims.length === 1 ? "" : "s"}.` : `Private. ${i.claims.length} verified claim${i.claims.length === 1 ? "" : "s"} ready to share when you choose.` },
  };
}
