import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { ButtonLink, DetLabel, Notice, PageHeader, PillCard, Tag, type Tone } from "@/components/ui/kit";
import { userState } from "@/lib/services/state";
import { A1, COMPETENCY_LABELS, SQL_TASKS, T3 } from "@/lib/tasks/catalog";
import { ROLE_LABELS } from "@/lib/market/types";
import { taxonomy } from "@/lib/services/market";
import type { SqlGrading } from "@/lib/grader/harness";
import type { AuditGrading, WritingGrading } from "@/lib/services/actions";
import type { EvidenceRow } from "@/lib/engine/types";
import { codeAssessments } from "@/lib/assessment/registry";
import type { DeterministicGrade } from "@/lib/assessment/types";

export const dynamic = "force-dynamic";

interface Event { at: string; tone: Tone; step: string; title: string; lines: string[]; tags: { t: string; tone: Tone }[]; href?: string; hrefLabel?: string }

const time = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const label = (c: string) => COMPETENCY_LABELS[c] ?? taxonomy.skills.find((s) => s.id === c)?.label ?? c;

function evidenceTags(rows: EvidenceRow[]): Event["tags"] {
  return rows.map((r) =>
    r.outcome === "passed" ? { t: `${label(r.competency)} → L${r.level}${r.confidence === "low" ? " (held for review)" : ""}`, tone: r.level === 3 ? "purple" : "teal" }
      : r.outcome === "failed" ? { t: `${label(r.competency)}: weakness`, tone: "orange" }
      : r.outcome === "verified" ? { t: `${label(r.competency)}: AI-verified ✓`, tone: "purple" }
      : { t: label(r.competency), tone: "stale" });
}

export default async function Journey() {
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const [subs, ledger, vivas, st] = await Promise.all([repo.listSubmissions(profile.id), repo.listEvidence(profile.id), repo.listVivas(profile.id), userState(repo, profile)]);
  const roadmaps: { generated_at: string; reason: string | null; items: number; weeks: number }[] = [];
  for (const r of await repo.listRoadmaps(profile.id)) roadmaps.push({ generated_at: r.generated_at, reason: r.reason, items: r.plan.items.length, weeks: new Set(r.plan.items.map((i) => i.week_start)).size });

  const ev: Event[] = [];
  const claims = ledger.filter((e) => e.outcome === "claimed").map((e) => e.competency).filter((c) => taxonomy.skills.some((s) => s.id === c));
  ev.push({ at: profile.created_at, tone: "ink", step: "Start", title: `Target: ${profile.target_role ? ROLE_LABELS[profile.target_role as keyof typeof ROLE_LABELS] : "Not sure yet"}`,
    lines: [`${profile.education ?? "Student"} · ${profile.hours_per_week} h/week.`, claims.length ? `Claimed ${claims.map(label).join(", ")}: recorded as L0, which never raises a level.` : "No skills claimed."], tags: [] });

  for (const s of [...subs].reverse()) {
    if (!s.grading) continue;
    const rows = ledger.filter((e) => e.source_submission === s.id);
    const g = s.grading as SqlGrading | WritingGrading | AuditGrading | { kind: "code"; assessment: DeterministicGrade } | { score: number };
    if ("kind" in g && g.kind === "sql") {
      const task = SQL_TASKS[g.task_id];
      const failed = g.tests.filter((t) => t.status === "fail" || t.status === "error");
      const isRetest = subs.some((o) => o.task_id === s.task_id && o.created_at < s.created_at && o.grading);
      ev.push({ at: s.created_at, tone: failed.length ? "orange" : "teal", step: isRetest ? "Retest" : "Work sample", title: `${task.title}: ${g.passed}/${g.total} hidden tests`,
        lines: [failed.length ? `Failed “${failed[0].title}”. Diagnosis: ${failed[0].diagnosis_hint}` : `Passed on 3 unseen datasets${isRetest ? " (a new dataset, not the one she failed on)" : ""}.`], tags: evidenceTags(rows), href: `/results/${s.id}`, hrefLabel: "See the tests" });
    } else if ("kind" in g && g.kind === "code") {
      const a = g.assessment;
      const failed = a.cases.filter((c) => c.status === "fail");
      ev.push({ at: s.created_at, tone: a.passed ? "teal" : "orange", step: "Code assessment", title: `${codeAssessments().find((v) => v.assessment_id === a.assessment_id)?.title ?? a.assessment_id}: ${a.score}/100`,
        lines: [failed.length ? `Failed ${failed.length} hidden check${failed.length > 1 ? "s" : ""}, first: “${failed[0].title}”.` : "Every hidden check passed on every variant."], tags: evidenceTags(rows), href: `/results/${s.id}`, hrefLabel: "See the checks" });
    } else if ("kind" in g && g.kind === "writing") {
      ev.push({ at: s.created_at, tone: "purple", step: "Explain", title: T3.title, lines: [g.status === "graded" ? `Rubric ${g.total}/${g.max} (AI-assessed, confidence ${g.confidence}).` : "Saved but not scored: AI scoring was unavailable, so no evidence was recorded."], tags: evidenceTags(rows), href: `/results/${s.id}`, hrefLabel: "See the rubric" });
    } else if ("kind" in g && g.kind === "audit") {
      const fixed = g.defects.filter((d) => d.fixed), missed = g.defects.filter((d) => !d.fixed);
      ev.push({ at: s.created_at, tone: "ink", step: "AI-output audit", title: `${A1.title}: fixed ${fixed.length} of 3`,
        lines: [`Found and fixed: ${fixed.map((d) => d.title).join(", ") || "none"}.`, missed.length ? `Missed: ${missed.map((d) => d.title).join(", ")}. Its witness dataset still fails.` : "All witnesses pass."], tags: [...evidenceTags(rows), { t: g.ai_verified ? "AI-verified ✓" : "Not AI-verified yet", tone: g.ai_verified ? "purple" : "stale" }], href: `/results/${s.id}`, hrefLabel: "See the witnesses" });
    } else if ("score" in g) {
      ev.push({ at: s.created_at, tone: "amber", step: "Taste task", title: `${s.task_id.replace("taste_", "")}: ${g.score}/100`, lines: ["Initial fit only: not evidence."], tags: [] });
    }
  }
  roadmaps.forEach((r, i) => ev.push({ at: r.generated_at, tone: "amber", step: `Roadmap v${i + 1}`, title: `${r.items} items over ${r.weeks} weeks`, lines: [`Why: ${r.reason ?? "—"}`], tags: [], href: "/roadmap", hrefLabel: "Open the roadmap" }));
  for (const v of vivas) {
    const res = v.result as { total: number; passed: boolean; granted?: string[]; unavailable?: boolean } | null;
    if (res) ev.push({ at: v.created_at, tone: "purple", step: "Viva", title: res.unavailable ? "Viva: not scored" : `Viva: ${res.total}/18 ${res.passed ? "passed" : "not passed"}`, lines: [res.passed ? `L3 Defended for ${(res.granted ?? []).map(label).join(", ")}.` : "No level changed."], tags: [], href: `/viva/${v.submission_id}`, hrefLabel: "Read the questions" });
  }
  ev.sort((a, b) => a.at.localeCompare(b.at));
  const r = st.readiness;
  const name = profile.is_demo ? (profile.display_name ?? "Priya").replace(" (demo)", "") : "You";

  return (
    <div>
      <PageHeader eyebrow={profile.is_demo ? "Demo candidate journey · seeded by running the real engine" : "Your journey"} title={profile.is_demo ? <>Priya&apos;s path from <span className="text-orange-ink">claims</span> to <span className="text-teal-ink">evidence</span></> : "From claims to evidence"}
        lead={profile.is_demo ? "Priya is a BCA final-year student from a Tier-3 college who claimed SQL, Excel and Python. Every score, diagnosis, level and roadmap reason below was produced by Meritly's engine running her submissions; only her answers were scripted." : "Every step you've taken, with the evidence it produced."}>
        <div className="flex flex-wrap gap-2"><DetLabel /><Tag tone="ink">{ev.length} events</Tag></div>
      </PageHeader>

      <ol className="relative grid gap-8 border-l-[1.5px] border-line pl-8 md:ml-4">
        {ev.map((e, i) => (
          <li key={i} className="relative">
            <span aria-hidden className={`absolute -left-[41px] top-7 h-4 w-4 rounded-full border-[3px] border-peach tone-${e.tone}`} style={{ background: "var(--c)" }} />
            <PillCard tone={e.tone} size="sm" className="px-7 py-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="eyebrow">{i + 1}. {e.step}</p>
                <span className="mono text-xs text-ink-soft">{time(e.at)}</span>
              </div>
              <h2 className="display card-title mt-1 text-2xl">{e.title}</h2>
              {e.lines.map((l, k) => <p key={k} className="mt-1 text-sm text-ink-soft">{l}</p>)}
              {e.tags.length > 0 && <div className="mt-3 flex flex-wrap gap-1">{e.tags.map((t, k) => <Tag key={k} tone={t.tone} className="text-xs">{t.t}</Tag>)}</div>}
              {e.href && <Link className="mt-3 inline-block text-sm font-medium underline underline-offset-4" href={e.href}>{e.hrefLabel}</Link>}
            </PillCard>
          </li>
        ))}
        <li className="relative">
          <span aria-hidden className="absolute -left-[41px] top-7 h-4 w-4 rounded-full border-[3px] border-peach bg-orange" />
          <PillCard tone="orange" size="md" className="px-8 py-8">
            <p className="eyebrow">Where {name === "You" ? "you stand" : `${name} stands`} now</p>
            <h2 className="display card-title mt-1 text-3xl">{r.label}: {r.state_label}</h2>
            <p className="mt-2 text-sm text-ink-soft">{r.counts.critical.met} of {r.counts.critical.in_scope} critical and {r.counts.important.met} of {r.counts.important.in_scope} important requirements met{r.next_action ? `. Next: ${r.next_action.action.title}.` : "."}</p>
            {r.next_action && <Notice tone="orange" className="mt-5" title={`Next step: ${r.next_action.action.title}`}>{r.next_action.action.steps.join(" ")}{r.next_action.action.href && <> <Link className="underline" href={r.next_action.action.href}>Start</Link></>}</Notice>}
            <div className="mt-6 flex flex-wrap gap-3">
              <ButtonLink href="/dashboard">Back to Home</ButtonLink>
              <ButtonLink href={`/passport/${profile.handle}`} variant="outline">Open the passport</ButtonLink>
              <ButtonLink href="/gaps" variant="outline">Gap map</ButtonLink>
            </div>
          </PillCard>
        </li>
      </ol>
    </div>
  );
}
