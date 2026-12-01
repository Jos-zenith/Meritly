import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { ButtonLink, DetLabel, Notice, PageHeader, PillCard, Section, Tag } from "@/components/ui/kit";
import { RequirementTable } from "@/components/requirement-table";
import { LevelLegend } from "@/components/level-legend";
import { userState } from "@/lib/services/state";
import { sourceInfo } from "@/lib/services/market";
import { SourceLine } from "@/components/source-line";
import { sourceText } from "@/lib/source-text";
import { PATHWAY_IDS, type ReadinessState } from "@/lib/evidence/pathway";

export const dynamic = "force-dynamic";

const STATE_TONE: Record<ReadinessState, "teal" | "amber" | "orange" | "ink" | "stale"> = {
  meets: "teal", approaching: "teal", developing_capability: "amber", building_foundations: "orange", evidence_insufficient: "stale", not_assessed: "ink",
};

export default async function GapsPage() {
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const st = await userState(repo, profile);
  const r = st.readiness;

  return (
    <div>
      <PageHeader eyebrow={`Gap map · ${r.label}${r.pathway_status === "pilot" ? " · pilot pathway" : ""}`}
        title={<span className="flex flex-wrap items-baseline gap-x-4"><span>{r.state_label}</span></span>}
        lead={<>{r.counts.critical.met} of {r.counts.critical.in_scope} critical requirements met · {r.counts.important.met} of {r.counts.important.in_scope} important. No percentage: a strong result in one area can never hide a missing critical one, and no evidence is never treated as inability.</>}>
        <div className="flex flex-wrap gap-2">
          <DetLabel />
          <Tag tone={STATE_TONE[r.state]} solid>{r.state_label}</Tag>
          {r.out_of_scope.length > 0 && <Tag tone="stale">{r.out_of_scope.length} not yet assessable</Tag>}
        </div>
      </PageHeader>

      <div className="mb-12 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <PillCard tone="ink" size="sm" className="px-7 py-6 text-sm">
          <p className="eyebrow mb-2">How this was decided</p>
          <ul className="grid list-disc gap-1 pl-5">{r.explanation.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="mt-3 text-xs text-ink-soft">{r.claim}</p>
          <details className="mt-2 text-xs text-ink-soft"><summary className="cursor-pointer py-1 underline underline-offset-2">Technical details</summary><p className="mono mt-1">{Object.entries(r.versions).map(([k, v]) => `${k} ${v}`).join(" · ")} · computed {r.computed_at.slice(0, 16).replace("T", " ")} UTC</p></details>
        </PillCard>
        {r.next_action && (
          <PillCard tone="orange" size="sm" className="px-7 py-6 text-sm">
            <p className="eyebrow mb-2">Most useful next step</p>
            <p className="card-title font-semibold">{r.next_action.action.title}</p>
            <ul className="mt-2 list-disc pl-5">{r.next_action.action.steps.map((s) => <li key={s}>{s}</li>)}</ul>
            <p className="mt-2 text-xs text-ink-soft"><b>Why first:</b> {r.next_action.reasons.slice(0, 3).join(" ")}</p>
            {r.next_action.action.href && <div className="mt-3"><ButtonLink href={r.next_action.action.href}>Start</ButtonLink></div>}
          </PillCard>
        )}
      </div>

      {r.pathway_status === "pilot" && (
        <Notice tone="amber" title="Pilot pathway" className="mb-10">
          The {r.label} requirements and assessments are still being validated; read this as guidance. Requirements Meritly cannot assess yet are listed but never counted.
        </Notice>
      )}

      <Section title="Requirements" kicker="Curated entry-level requirements · open a row for the evidence and reasoning">
        <LevelLegend className="mb-8" compact />
        <RequirementTable result={r} />
        <SourceLine className="mt-6" text={`Requirements are curated (pathways ${r.versions.pathways}); market demand is only a tie-breaker for priority. Market data: ${sourceText(sourceInfo(st.role as never))}`} />
      </Section>

      <Section title="Other pathways" kicker="Readiness is always pathway-specific">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {PATHWAY_IDS.map((p) => {
            const o = st.pathways[p];
            return (
              <PillCard key={p} tone={p === r.pathway ? "teal" : "ink"} size="sm" className="px-6 py-5 text-sm">
                <p className="font-semibold">{o.label}{o.pathway_status === "pilot" ? " (pilot)" : ""}</p>
                <Tag tone={STATE_TONE[o.state]} className="mt-2">{o.state_label}</Tag>
                <p className="mt-2 text-ink-soft">{o.counts.critical.met} of {o.counts.critical.in_scope} critical met</p>
              </PillCard>
            );
          })}
        </div>
        <p className="mt-4 text-sm text-ink-soft">Change your target pathway on your <Link className="underline" href="/profile">profile</Link>.</p>
      </Section>

      <div className="flex flex-wrap gap-4">
        <ButtonLink href="/roadmap" size="lg">Turn this into a week-by-week plan</ButtonLink>
      </div>
    </div>
  );
}
