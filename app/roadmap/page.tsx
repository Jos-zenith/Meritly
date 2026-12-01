import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { AiLabel, CardTitle, DetLabel, Notice, PageHeader, PillCard, Section, StaggerGrid, Tag, TagRow } from "@/components/ui/kit";
import { RegenerateRoadmap } from "@/components/regenerate-roadmap";
import { currentRoadmap } from "@/lib/services/actions";
import { sourceInfo } from "@/lib/services/market";
import { SourceLine } from "@/components/source-line";
import { sourceText } from "@/lib/source-text";
import type { Role } from "@/lib/market/types";
import { itemStatus, PlanItem } from "@/lib/engine/roadmap";
import { ROLE_LABELS } from "@/lib/market/types";
import { fmtDate } from "@/lib/ui";
import { taskHref } from "@/lib/ux/links";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; tone: "teal" | "amber" | "stale" | "orange" }> = {
  done: { label: "Done", tone: "teal" },
  in_progress: { label: "In progress", tone: "amber" },
  todo: { label: "To do", tone: "stale" },
  unverified: { label: "Self-reported", tone: "orange" },
};


export default async function RoadmapPage() {
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const { row, reasons, state, stale } = await currentRoadmap(repo, profile, { persist: !viewer.readOnly, sessionId: viewer.userId! });
  if (!row) return <Notice title="No roadmap yet">Complete onboarding to get one.</Notice>;
  const plan = row.plan;
  const ph = plan.phrasing ?? {};
  const weeks = [...new Set(plan.items.map((i) => i.week_start))].sort((a, b) => a - b);
  const targets = new Map(state.readiness.requirements.map((r) => [r.requirement.competency, r.requirement.target_level as number]));
  const status = (it: PlanItem) => itemStatus(it, state.states, row.generated_at, (c) => targets.get(c) ?? 2);
  // Next three items that are not done yet (an item is done only when evidence shows it).
  const first = plan.items.filter((i) => status(i) !== "done").slice(0, 3);
  const done = plan.items.filter((i) => status(i) === "done").length;

  return (
    <div>
      <PageHeader eyebrow={`Roadmap · ${ROLE_LABELS[plan.role as keyof typeof ROLE_LABELS] ?? plan.role} · ${plan.hours_per_week} h/week${plan.target_weeks ? ` · ${plan.target_weeks} weeks` : ""}`}
        title={<>{weeks.length} weeks, <span className="text-orange">{plan.total_hours} hours</span>, every step produces evidence</>}
        lead={<>Scheduled by deterministic code from your gap list: highest priority first, prerequisites before what depends on them, at most one learning and one evidence item per week, a retest after every weakness. {done} of {plan.items.length} items done.</>}>
        <div className="flex flex-wrap gap-2">
          <DetLabel /><Tag tone="ink">{plan.engine_version}</Tag>
          {plan.phrasing_source === "llm" ? <AiLabel /> : <Tag tone="teal">Template phrasing</Tag>}
          <Tag tone="ink">Generated {fmtDate(row.generated_at)}</Tag>
        </div>
        <SourceLine text={`"Appears in N of M JDs" below: ${sourceText(sourceInfo(plan.role as Role))}`} />
      </PageHeader>

      <div className="mb-12 grid gap-4">
        {row.reason && <Notice tone="teal" title="Roadmap updated because…">{row.reason}</Notice>}
        {stale && reasons.length > 0 && <Notice tone="amber" title="This plan would update because…">{reasons.join(" ")} (Read-only demo: not regenerated.)</Notice>}
        <RegenerateRoadmap readOnly={viewer.readOnly} />
      </div>

      <Section title="Start here" kicker="Next up">
        <StaggerGrid>
          {first.map((it, i) => {
            const p = ph[it.id] ?? { title: it.title, why: "", deliverable: it.deliverable };
            const href = taskHref(it);
            const tone = it.kind === "learn" ? "amber" : it.kind === "retest" ? "orange" : it.kind === "prep" ? "purple" : "teal";
            return (
              <PillCard key={it.id} tone={tone} href={href ?? undefined} className="flex min-h-[260px] flex-col items-center justify-between px-9 py-10 text-center">
                <div>
                  <p className="eyebrow mb-2">Week {it.week_start}{it.week_end > it.week_start ? `–${it.week_end}` : ""} · {it.kind}</p>
                  <CardTitle className="text-[clamp(1.35rem,2vw,1.85rem)]">{p.title}</CardTitle>
                  <p className="mx-auto mt-2 max-w-[19rem] text-sm text-ink-soft">{p.why}</p>
                </div>
                <TagRow className="mt-4"><Tag tone={tone}>{it.est_hours} h</Tag><Tag tone={STATUS[status(it)].tone}>{STATUS[status(it)].label}</Tag>{i === 0 && <Tag tone={tone} solid>Now</Tag>}</TagRow>
              </PillCard>
            );
          })}
        </StaggerGrid>
      </Section>

      <Section title="Week by week" kicker="Timeline · Focus · Activity · Evidence required · Status">
        <div className="overflow-x-auto rounded-[32px] bg-white p-2">
          <table className="data-table min-w-[860px]">
            <thead><tr><th className="w-24">Timeline</th><th className="w-48">Focus</th><th>Activity</th><th className="w-64">Evidence required</th><th className="w-28">Status</th></tr></thead>
            <tbody>
              {weeks.flatMap((w) => plan.items.filter((i) => i.week_start === w).map((it, k) => {
                const p = ph[it.id] ?? { title: it.title, why: "", deliverable: it.deliverable };
                const href = taskHref(it);
                const s = STATUS[status(it)];
                return (
                  <tr key={it.id}>
                    <td className="mono font-medium">{k === 0 ? `Week ${w}${it.week_end > w ? `–${it.week_end}` : ""}` : ""}</td>
                    <td><span className="font-medium">{it.focus}</span>{it.targets.length > 1 && <span className="block text-xs text-ink-soft">+{it.targets.length - 1} more</span>}</td>
                    <td>
                      <span className="font-semibold">{href ? <Link className="underline underline-offset-4" href={href}>{p.title}</Link> : p.title}</span>
                      <Tag tone={it.kind === "learn" ? "amber" : it.kind === "retest" ? "orange" : it.kind === "prep" ? "purple" : "teal"} className="ml-2 text-xs">{it.kind} · {it.est_hours} h</Tag>
                      {p.why && <span className="mt-1 block text-ink-soft">{p.why}</span>}
                      <span className="mt-1 block text-xs">Deliverable: {p.deliverable}</span>
                      {it.resources && <span className="mt-1 block text-xs">{it.resources.map((r) => <a key={r.url} className="mr-3 underline underline-offset-2" href={r.url} target="_blank" rel="noreferrer">{r.title}</a>)}</span>}
                    </td>
                    <td className="text-xs">{it.evidence_rule}</td>
                    <td><Tag tone={s.tone}>{s.label}</Tag></td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
        {plan.later.length > 0 && (
          <p className="mt-4 text-sm text-ink-soft">Beyond your {plan.target_weeks ?? 26}-week window ({plan.later.length} items): {plan.later.map((i) => ph[i.id]?.title ?? i.title).join(" · ")}. Add hours per week in your <Link className="underline" href="/profile">profile</Link> to fit them in.</p>
        )}
      </Section>
    </div>
  );
}
