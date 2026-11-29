import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { ButtonLink, DetLabel, Notice, PageHeader, Section, Tag } from "@/components/ui/kit";
import { GapExplorer, GapRow } from "@/components/gap-explorer";
import { userState } from "@/lib/services/state";
import { latestSnapshot } from "@/lib/services/market";
import { ROLE_LABELS } from "@/lib/market/types";
import { LIBRARY } from "@/lib/tasks/projects";
import { fmtDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function GapsPage() {
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const st = await userState(repo, profile);
  const r = st.readiness;
  const snap = latestSnapshot(st.role);

  const rows: GapRow[] = st.gaps.map((g) => {
    const best = g.state.evidence[0];
    const task = LIBRARY.find((i) => i.kind === "evidence" && i.task_id && i.targets.includes(g.node.id));
    return {
      id: g.node.id, label: g.node.label, skill: g.node.skill_label, weight: g.node.weight, band: g.node.band, support: g.node.support,
      assessable: g.node.assessable, state: g.state.state, level: g.state.level, stale: g.state.stale, ai_verified: g.state.ai_verified, claimed: g.state.claimed,
      severity: g.severity, priority: g.gap_priority, last: g.state.last_assessed_at ? fmtDate(g.state.last_assessed_at) : null,
      evidence_href: best?.source_submission ? `/results/${best.source_submission}` : null, evidence_reason: best?.reason ?? null,
      task_href: task?.task_id ? (task.task_id === "a1_revenue_audit" ? `/audit/${task.task_id}` : `/assess/${task.task_id}`) : null,
      needs_review: g.state.needs_review.length > 0,
    };
  });

  return (
    <div>
      <PageHeader eyebrow={`Gap map · ${ROLE_LABELS[st.role]} · ${snap?.jd_count ?? 0} JDs`} title={
        <span className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
          <a href="#breakdown" className="hover:underline">Demonstrated {r.demonstrated ?? "–"}</a><span className="text-line">·</span>
          <a href="#breakdown" className="hover:underline">Coverage {r.coverage}%</a><span className="text-line">·</span>
          <a href="#critical" className="text-orange-ink hover:underline">{r.critical_unassessed} critical unassessed</a>
        </span>
      } lead={<>Never a single “% job-ready”. <b>Demonstrated</b> is your weighted score over what has been assessed (L1 = 40, L2 = 75, L3 = 100, weakness = 0). <b>Coverage</b> is how much of the role&apos;s market weight you have any evidence for. Claimed skills count for nothing.</>}>
        <div className="flex flex-wrap gap-2">
          <DetLabel />
          <Tag tone="ink">{r.assessed_count} of {r.total_count} competencies assessed</Tag>
          <Tag tone={r.stale_count ? "stale" : "teal"}>Freshness {r.freshness ?? "–"}%{r.stale_count ? ` · ${r.stale_count} stale` : ""}</Tag>
          <Tag tone="purple">{r.ai_verified_count} AI-verified ✓</Tag>
        </div>
      </PageHeader>

      {st.role !== "data_analyst" && (
        <Notice tone="amber" title="Full assessment pathway coming" className="mb-12">
          Meritly can grade Data Analyst competencies today. Your {ROLE_LABELS[st.role]} gap map below is honest about that: these skills stay <b>unassessed</b> rather than being guessed. Your <Link className="underline" href="/roadmap">roadmap</Link> is built from the market weights and taxonomy.
        </Notice>
      )}

      <GapExplorer rows={rows} />

      <Section title="Where the numbers come from" kicker="Breakdown" className="mt-20">
        <div id="breakdown" className="overflow-x-auto rounded-[28px] bg-white p-2">
          <table className="data-table">
            <thead><tr><th>Competency</th><th>Weight</th><th>State</th><th>Score used</th><th>Weight × score</th><th>Evidence</th></tr></thead>
            <tbody>
              {r.breakdown.map((b) => {
                const row = rows.find((x) => x.id === b.id)!;
                return (
                  <tr key={b.id} id={r.critical_unassessed_ids.includes(b.id) ? undefined : undefined}>
                    <td className="font-medium">{row.label}</td>
                    <td className="mono">{b.weight}</td>
                    <td>{b.state}</td>
                    <td className="mono">{b.score ?? "not assessed (excluded)"}</td>
                    <td className="mono">{b.score === null ? "–" : b.weight * b.score}</td>
                    <td>{row.evidence_href ? <Link className="underline" href={row.evidence_href}>artefact</Link> : row.task_href ? <Link className="underline" href={row.task_href}>assess</Link> : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p id="critical" className="mt-4 text-sm text-ink-soft">
          Critical unassessed (High weight, no evidence): {r.critical_unassessed_ids.map((id) => rows.find((x) => x.id === id)?.label).join(", ") || "none"}.
        </p>
      </Section>

      <div className="flex flex-wrap gap-4">
        <ButtonLink href="/roadmap" size="lg">Turn this into a week-by-week plan</ButtonLink>
      </div>
    </div>
  );
}
