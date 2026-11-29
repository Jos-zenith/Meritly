import { notFound, redirect } from "next/navigation";
import { adminRepo, getViewer, repoFor } from "@/lib/db";
import { DetLabel, Notice, PageHeader, Section, Tag, AiLabel } from "@/components/ui/kit";
import { userState } from "@/lib/services/state";
import { ROLE_LABELS } from "@/lib/market/types";
import { latestSnapshot } from "@/lib/services/market";
import { LEVEL_NAMES } from "@/lib/engine/evidence";
import type { SqlGrading } from "@/lib/grader/harness";
import type { AuditGrading, WritingGrading } from "@/lib/services/actions";
import { SQL_TASKS, T3, A1, COMPETENCY_LABELS } from "@/lib/tasks/catalog";
import { cn, fmtDate } from "@/lib/ui";
import { PassportToggle } from "@/components/passport-toggle";

export const dynamic = "force-dynamic";

export default async function Passport({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const viewer = await getViewer();
  const ownRepo = await repoFor(viewer);
  if (handle === "me") {
    const me = viewer.userId ? await ownRepo.getProfile(viewer.userId) : null;
    if (!me) redirect("/onboarding");
    redirect(`/passport/${me.handle}`);
  }
  // Public read goes through the server with the consent check; owners always see their own.
  const profile = await adminRepo().getProfileByHandle(handle);
  if (!profile) notFound();
  const isOwner = profile.id === viewer.userId;
  if (!profile.passport_public && !isOwner) {
    return <Notice title="This passport is private">Its owner hasn&apos;t made it public. Passports are hidden until the owner turns on sharing.</Notice>;
  }
  const repo = adminRepo();
  const st = await userState(repo, profile);
  const subs = (await repo.listSubmissions(profile.id)).filter((s) => s.grading && s.kind !== "taste");
  const vivas = await repo.listVivas(profile.id);
  const r = st.readiness;
  const snap = latestSnapshot(st.role);
  const assessed = st.gaps.filter((g) => g.state.state !== "unassessed").sort((a, b) => b.state.level - a.state.level || b.node.weight - a.node.weight);

  return (
    <div>
      {isOwner && (
        <div className="mb-10 flex flex-wrap items-center gap-4 rounded-full bg-white px-6 py-3 text-sm">
          <span>{profile.passport_public ? "Public: anyone with the link can see this page." : "Private preview: only you can see this page."}</span>
          {!viewer.readOnly && <PassportToggle isPublic={profile.passport_public} />}
        </div>
      )}
      <PageHeader eyebrow={`Evidence passport · ${profile.display_name ?? profile.handle}${profile.education ? ` · ${profile.education}` : ""}`}
        title={<>Target: {ROLE_LABELS[st.role]}<br /><span className="text-orange">Demonstrated {r.demonstrated ?? "–"} · Coverage {r.coverage}% · {r.critical_unassessed} critical unassessed</span></>}
        lead={`Every level below links to the work that earned it. Measured against ${snap?.jd_count ?? 0} fresher-level ${ROLE_LABELS[st.role]} JDs (snapshot ${fmtDate(snap?.built_at)}). Self-reported skills are not counted.`}>
        <div className="flex flex-wrap gap-2"><DetLabel /><Tag tone="purple">{r.ai_verified_count} AI-verified ✓</Tag>{r.stale_count > 0 && <Tag tone="stale">{r.stale_count} stale</Tag>}</div>
      </PageHeader>

      <Section title="Competencies with evidence" kicker="Levels · dates">
        <div className="overflow-x-auto rounded-[28px] bg-white p-2">
          <table className="data-table">
            <thead><tr><th>Competency</th><th>Market weight</th><th>Level</th><th>AI-verified</th><th>Last assessed</th><th>Basis</th></tr></thead>
            <tbody>
              {assessed.map((g) => (
                <tr key={g.node.id} className={cn(g.state.stale && "opacity-60")}>
                  <td className="font-medium">{g.node.label}</td>
                  <td className="mono">{g.node.weight}</td>
                  <td>{g.state.state === "weakness" ? <Tag tone="orange">Not yet passed</Tag> : <Tag tone={g.state.level === 3 ? "purple" : "teal"} solid>L{g.state.level} {LEVEL_NAMES[g.state.level]}</Tag>}{g.state.stale && <Tag tone="stale" className="ml-1">stale</Tag>}</td>
                  <td>{g.state.ai_verified ? "✓" : "—"}</td>
                  <td>{fmtDate(g.state.last_assessed_at)}</td>
                  <td className="text-xs text-ink-soft">{g.state.evidence[0]?.reason}</td>
                </tr>
              ))}
              {!assessed.length && <tr><td colSpan={6} className="text-ink-soft">No assessed competencies yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-ink-soft">Not yet assessed: {st.gaps.filter((g) => g.state.state === "unassessed").map((g) => g.node.label).join(", ") || "none"}.</p>
      </Section>

      <Section title="Artefacts" kicker="The work behind the levels">
        <div className="grid gap-4">
          {subs.slice(0, 8).map((s) => {
            const title = SQL_TASKS[s.task_id]?.title ?? (s.task_id === T3.id ? T3.title : s.task_id === A1.id ? A1.title : s.task_id);
            const g = s.grading as SqlGrading | WritingGrading | AuditGrading;
            const viva = vivas.find((v) => v.submission_id === s.id && v.result) as { result: { total: number; passed: boolean } } | undefined;
            return (
              <details key={s.id} className="rounded-[28px] bg-white px-6 py-4">
                <summary className="flex cursor-pointer flex-wrap items-center gap-3">
                  <span className="font-semibold">{title}</span>
                  <span className="text-sm text-ink-soft">{fmtDate(s.created_at)}</span>
                  {g.kind === "sql" && <Tag tone={g.passed === g.total ? "teal" : "orange"}>{g.passed}/{g.total} hidden tests</Tag>}
                  {g.kind === "writing" && g.status === "graded" && <><Tag tone="purple">{g.total}/{g.max} rubric</Tag><AiLabel /></>}
                  {g.kind === "audit" && <Tag tone={g.ai_verified ? "purple" : "stale"}>{g.defects.filter((d) => d.fixed).length}/3 defects fixed</Tag>}
                  {viva && <Tag tone={viva.result.passed ? "purple" : "stale"}>viva {viva.result.total}/18</Tag>}
                </summary>
                <div className="mt-4 grid gap-3 text-sm">
                  {g.kind === "sql" && (
                    <>
                      <pre className="mono overflow-x-auto rounded-[18px] bg-peach p-4 text-xs">{s.answer}</pre>
                      <ul className="grid gap-1">{g.tests.map((t) => <li key={t.id}>{t.status === "pass" ? "✓" : t.status === "skipped" ? "–" : "✗"} {t.title} <span className="text-ink-soft">({t.competencies.map((c) => COMPETENCY_LABELS[c] ?? c).join(", ") || "end-to-end"})</span></li>)}</ul>
                    </>
                  )}
                  {g.kind === "writing" && <><p className="whitespace-pre-wrap rounded-[18px] bg-peach p-4">{s.answer}</p>{g.criteria?.map((c) => <p key={c.id}>{c.label}: <b>{c.score ?? "–"}/2</b></p>)}</>}
                  {g.kind === "audit" && g.defects.map((d) => <p key={d.id}>{d.id} {d.title}: {d.fixed ? "fixed" : "not fixed"}, {d.found_unaided ? "found unaided" : d.found ? "found after hint" : "not found"}</p>)}
                </div>
              </details>
            );
          })}
          {!subs.length && <p className="text-ink-soft">No artefacts yet.</p>}
        </div>
      </Section>

      <Section title="Methodology" kicker="How to read this">
        <div className="grid gap-3 text-sm text-ink-soft md:grid-cols-2">
          <p><b className="text-ink">L2 Applied</b> means every hidden test tagged with the competency passed on 3 datasets the student never saw. <b className="text-ink">L3 Defended</b> adds a passed viva on that same submission. <b className="text-ink">AI-verified</b> means they found and fixed planted bugs in an AI-written query.</p>
          <p>Grading, levels and the readiness numbers are deterministic. Written work and vivas are scored by an LLM judge (uncalibrated beta) that must quote the student verbatim and agree with itself across two runs. Evidence older than 60 days is marked stale. This is evidence of skills, not a hiring guarantee.</p>
        </div>
      </Section>
    </div>
  );
}
