import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { ButtonLink, Notice, PageHeader, PillCard, Section, Tag } from "@/components/ui/kit";
import { userState } from "@/lib/services/state";
import { itemStatus } from "@/lib/engine/roadmap";
import { dashboardModel } from "@/lib/ux/dashboard";
import { taskHref } from "@/lib/ux/links";
import { GAP_LABEL, type ReadinessState } from "@/lib/evidence/pathway";
import { SQL_TASKS, T3, A1 } from "@/lib/tasks/catalog";
import { codeAssessments } from "@/lib/assessment/registry";
import { fmtDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

const STATE_TONE: Record<ReadinessState, "teal" | "amber" | "orange" | "ink" | "stale"> = {
  meets: "teal", approaching: "teal", developing_capability: "amber", building_foundations: "orange", evidence_insufficient: "stale", not_assessed: "ink",
};
/** Literal class names so Tailwind generates them (existing tokens only). */
const STATE_TEXT: Record<ReadinessState, string> = { meets: "text-teal-ink", approaching: "text-teal-ink", developing_capability: "text-amber-ink", building_foundations: "text-orange-ink", evidence_insufficient: "text-ink-soft", not_assessed: "text-ink" };
const titleOf = (id: string) => SQL_TASKS[id]?.title ?? (id === T3.id ? T3.title : id === A1.id ? A1.title : codeAssessments().find((v) => v.assessment_id === id)?.title ?? id);

/** Home: where you are, what is done, what remains, what to do next. Everything from the evidence engine. */
export default async function Dashboard() {
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const [st, submissions, vivas, roadmapRow] = await Promise.all([userState(repo, profile), repo.listSubmissions(profile.id), repo.listVivas(profile.id), repo.latestRoadmap(profile.id)]);
  const r = st.readiness;
  const targets = new Map(r.requirements.map((q) => [q.requirement.competency, q.requirement.target_level as number]));
  const roadmap = roadmapRow ? roadmapRow.plan.items.map((it) => ({
    id: it.id, title: roadmapRow.plan.phrasing?.[it.id]?.title ?? it.title, href: taskHref(it), kind: it.kind, week: it.week_start,
    status: itemStatus(it, st.states, roadmapRow.generated_at, (c) => targets.get(c) ?? 2),
  })) : null;
  const d = dashboardModel({ readiness: r, claims: st.claims, evaluations: st.evaluations, submissions, vivas, roadmap, passport: { public: profile.passport_public, handle: profile.handle }, titleOf });
  const next = r.next_action;

  return (
    <div>
      <PageHeader eyebrow={`Home · ${profile.display_name ?? profile.handle}`} title={<>{r.label}: <span className={STATE_TEXT[r.state]}>{r.state_label}</span></>} lead={d.intro}>
        <div className="flex flex-wrap gap-2">
          <Tag tone={STATE_TONE[r.state]} solid>{r.state_label}</Tag>
          {r.pathway_status === "pilot" && <Tag tone="amber">Pilot pathway</Tag>}
          <Link className="inline-flex min-h-6 items-center text-sm underline underline-offset-4" href="/profile">Change pathway</Link>
        </div>
      </PageHeader>

      <div className="mb-16 grid grid-cols-1 gap-8 lg:grid-cols-[1.15fr_1fr]">
        {next ? (
          <PillCard tone="orange" size="md" className="px-8 py-9">
            <p className="eyebrow mb-2">Your next step</p>
            <h2 className="card-title display text-[clamp(1.5rem,2.4vw,2rem)]">{next.action.title}</h2>
            <ul className="mt-3 list-disc pl-5 text-sm">{next.action.steps.map((s) => <li key={s}>{s}</li>)}</ul>
            <p className="mt-3 text-sm text-ink-soft"><b>Why this first:</b> {next.reasons[0]}</p>
            <p className="mt-1 text-xs text-ink-soft"><b>Done when:</b> {next.action.completion_criteria}</p>
            {next.action.href && <div className="mt-5"><ButtonLink href={next.action.href}>Start</ButtonLink></div>}
          </PillCard>
        ) : (
          <PillCard tone="teal" size="md" className="px-8 py-9">
            <p className="eyebrow mb-2">Your next step</p>
            <h2 className="card-title display text-[clamp(1.5rem,2.4vw,2rem)]">Nothing open that Meritly can assess</h2>
            <p className="mt-3 text-sm text-ink-soft">Every in-scope requirement is met. Share your Passport, or defend your work in a viva.</p>
          </PillCard>
        )}

        <div className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-4">
          <div className="rounded-[28px] bg-white px-6 py-5">
            <p className="eyebrow mb-2">Requirements met</p>
            <ul className="grid gap-1 text-sm">
              <li><b>{r.counts.critical.met} of {r.counts.critical.in_scope}</b> critical</li>
              <li><b>{r.counts.important.met} of {r.counts.important.in_scope}</b> important</li>
              {r.out_of_scope.length > 0 && <li className="text-ink-soft">{r.out_of_scope.length} not yet assessable in Meritly (not counted)</li>}
            </ul>
            <Link className="mt-3 inline-flex min-h-6 items-center text-sm underline underline-offset-4" href="/gaps">See every requirement and why</Link>
          </div>
          <div className="rounded-[28px] bg-white px-6 py-5">
            <p className="eyebrow mb-2">Passport</p>
            <p className="text-sm">{d.passport.text}</p>
            <Link className="mt-2 inline-flex min-h-6 items-center text-sm underline underline-offset-4" href={d.passport.href}>Open your Passport</Link>
          </div>
        </div>
      </div>

      <Section title="Most important gaps" kicker="From your pathway requirements · highest priority first" action={<Link className="inline-flex min-h-6 items-center text-sm underline underline-offset-4" href="/gaps">Gap map</Link>}>
        {d.gaps.length ? (
          <ul className="grid gap-3">
            {d.gaps.map((g) => (
              <li key={g.competency} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[24px] bg-white px-6 py-4">
                <span className="font-semibold">{g.label}</span>
                <Tag tone={g.gap === "attempted_not_demonstrated" ? "orange" : g.gap === "below_target" || g.gap === "insufficient_confidence" ? "amber" : "ink"}>{GAP_LABEL[g.gap as keyof typeof GAP_LABEL]}</Tag>
                <span className="text-sm text-ink-soft">Level {g.now} now · level {g.target} required · {g.criticality}</span>
                <Link className="ml-auto inline-flex min-h-6 items-center text-sm underline underline-offset-4" href={`/gaps#req-${g.competency}`}>Why and how to close it</Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-ink-soft">No open gaps that Meritly can assess.</p>}
      </Section>

      <div className="mb-16 grid grid-cols-1 gap-10 lg:grid-cols-2">
        <Section title="Recent assessments" kicker="Completed work" className="mb-0">
          {d.recent.length ? (
            <ul className="grid gap-2">
              {d.recent.map((x) => (
                <li key={x.id}><Link href={x.href} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[24px] bg-white px-5 py-3 hover:underline">
                  <span className="font-semibold">{x.title}</span><Tag tone={x.tone}>{x.outcome}</Tag><span className="text-xs text-ink-soft">{fmtDate(x.date)}</span>
                </Link></li>
              ))}
            </ul>
          ) : (
            <Notice title="No assessment activity yet">Assessments are short, realistic tasks graded by hidden tests on data you have not seen. <Link className="underline" href="/assess">See the assessments</Link>.</Notice>
          )}
        </Section>
        <Section title="Demonstrated" kicker="Accepted evidence only" className="mb-0">
          {d.demonstrated.length ? (
            <ul className="grid gap-2">
              {d.demonstrated.map((c) => <li key={c.label} className="flex flex-wrap items-center gap-2 rounded-[24px] bg-white px-5 py-3"><span className="font-semibold">{c.label}</span><Tag tone={c.level >= 2 ? "teal" : "amber"}>L{c.level} {c.level_name}</Tag><span className="text-xs text-ink-soft">confidence {c.confidence}</span></li>)}
            </ul>
          ) : <p className="text-sm text-ink-soft">Nothing demonstrated yet. Levels appear here only when an assessment proves them.</p>}
          {d.not_yet.length > 0 && <p className="mt-3 text-sm"><b>Not yet demonstrated (attempted):</b> {d.not_yet.join(", ")}.</p>}
          {d.pending_review.length > 0 && <p className="mt-2 text-sm"><b>Insufficient evidence (waiting for review):</b> {d.pending_review.join(", ")}.</p>}
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
        <Section title="Roadmap" kicker="This week and next" className="mb-0" action={<Link className="inline-flex min-h-6 items-center text-sm underline underline-offset-4" href="/roadmap">Full roadmap</Link>}>
          {d.roadmap ? (
            d.roadmap.next.length ? (
              <ul className="grid gap-2">
                {d.roadmap.next.map((it) => <li key={it.id} className="flex flex-wrap items-center gap-2 rounded-[24px] bg-white px-5 py-3"><span className="mono text-xs text-ink-soft">Week {it.week}</span>{it.href ? <Link className="font-semibold underline underline-offset-4" href={it.href}>{it.title}</Link> : <span className="font-semibold">{it.title}</span>}<Tag tone={it.status === "in_progress" ? "amber" : "stale"}>{it.status === "in_progress" ? "In progress" : "To do"}</Tag></li>)}
                <li className="text-xs text-ink-soft">{d.roadmap.done} of {d.roadmap.total} roadmap items done. An item is done only when an assessment shows the skill, not when you finish the activity.</li>
              </ul>
            ) : <p className="text-sm text-ink-soft">Every roadmap item is done.</p>
          ) : <p className="text-sm text-ink-soft">No roadmap yet. <Link className="underline" href="/roadmap">Create it from your gaps</Link>.</p>}
        </Section>
        <Section title="Viva" kicker="Defend your own work" className="mb-0">
          <p className="text-sm">{d.viva.text}</p>
          {d.viva.href && <div className="mt-3"><ButtonLink variant="outline" size="sm" href={d.viva.href}>{d.viva.state === "in_progress" ? "Resume the viva" : d.viva.state === "completed" ? "See the viva" : "Start a viva"}</ButtonLink></div>}
          <p className="mt-3 text-xs text-ink-soft"><Link className="underline" href="/journey">Your full history</Link></p>
        </Section>
      </div>
    </div>
  );
}
