import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { DetLabel, Notice, PageHeader, PillCard, Tag, TagRow } from "@/components/ui/kit";
import { CodeWorkspace } from "@/components/code-workspace";
import { latestPublished } from "@/lib/assessment/registry";
import { executionAvailable, startCodeAttempt } from "@/lib/assessment/service";
import { COMPETENCY_LABELS } from "@/lib/tasks/catalog";

export const dynamic = "force-dynamic";

const PATHWAY = { backend_dev: "Backend", ml_engineer: "AI/ML", data_analyst: "Data Analyst" } as const;

export default async function CodeAssessmentPage({ params, searchParams }: { params: Promise<{ assessmentId: string }>; searchParams: Promise<{ attempt?: string }> }) {
  const { assessmentId } = await params;
  const { attempt: attemptParam } = await searchParams;
  const v = latestPublished(decodeURIComponent(assessmentId));
  if (!v || v.kind !== "code") notFound();
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const available = executionAvailable(v);
  // Server-issued attempt, pinned to this exact version (reused while open). Hidden seeds never leave the server.
  // A running or infrastructure-failed attempt is resumed from ?attempt= (set after submitting) so a reload keeps it.
  const resumed = attemptParam ? await repo.getAttempt(attemptParam).catch(() => null) : null;
  const resume = resumed && resumed.user_id === profile.id && resumed.kind === "code" && resumed.assessment_id === v.assessment_id && ["queued", "executing", "grading_failed"].includes(resumed.status) ? resumed : null;
  const attempt = resume ?? (!viewer.readOnly && available ? (await startCodeAttempt(repo, profile.id, v.assessment_id)).attempt : null);

  return (
    <div>
      <PageHeader eyebrow={`${PATHWAY[v.pathway]} · Python · ${v.time_minutes} min · v${v.version}`} title={v.title} lead={v.context}>
        <div className="flex flex-wrap gap-2">
          <DetLabel />
          <Tag tone="ink">Hidden test sessions · sandboxed, no network</Tag>
          {v.validity === "internal_pilot" && <Tag tone="amber" title="Calibrated against reference and deliberately broken solutions; not yet validated on real candidates.">Pilot</Tag>}
        </div>
      </PageHeader>
      {viewer.readOnly && <Notice tone="ink" className="mb-8">You are browsing a read-only demo account. <Link className="underline" href="/onboarding">Start your own</Link> to submit.</Notice>}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <aside className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-6 text-sm">
          <div>
            <p className="eyebrow mb-2 text-ink">Objective</p>
            <p>{v.objective}</p>
          </div>
          <div>
            <p className="eyebrow mb-2 text-ink">Requirements</p>
            <ul className="grid gap-2">{v.instructions.map((r) => <li key={r} className="flex gap-2"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-orange" aria-hidden />{r}</li>)}</ul>
          </div>
          <div>
            <p className="eyebrow mb-2 text-ink">Input / output</p>
            <p className="text-ink-soft">{v.io_contract}</p>
          </div>
          {v.examples.map((e) => (
            <PillCard key={e.title} tone="ink" size="sm" className="px-5 py-3">
              <p className="eyebrow mb-1">Example · {e.title}</p>
              <pre className="mono whitespace-pre-wrap text-xs">{e.input}{"\n→ "}{e.output}</pre>
            </PillCard>
          ))}
          {v.assessment_id === "ml.fraud_imbalanced" && (
            <div>
              <p className="eyebrow mb-2 text-ink">Practice data (public seed, not graded)</p>
              <p className="text-ink-soft"><a className="underline" href="/api/assess/practice/ml.fraud_imbalanced?file=train">Labelled training sample (CSV)</a> · <a className="underline" href="/api/assess/practice/ml.fraud_imbalanced?file=stdin">full stdin file</a> to run <span className="mono">python solution.py &lt; fraud_practice_stdin.txt</span> locally.</p>
            </div>
          )}
          <div>
            <p className="eyebrow mb-2 text-ink">How it is scored</p>
            <ul className="grid gap-1">{v.grading.dimensions.map((d) => <li key={d.id}><b>{d.label}</b> · {Math.round(d.weight * 100)}% <span className="text-ink-soft">— {d.rationale}</span></li>)}</ul>
            <p className="mt-2 text-ink-soft">{v.grading.rationale} Pass mark {v.grading.pass_threshold}/100.</p>
          </div>
          <TagRow>{v.competencies.map((c) => <Tag key={c} tone="teal">{COMPETENCY_LABELS[c] ?? c}</Tag>)}</TagRow>
        </aside>
        <CodeWorkspace assessmentId={v.assessment_id} attemptId={attempt?.id ?? ""} starter={v.starter} readOnly={viewer.readOnly} available={available} initialStatus={attempt?.status ?? "issued"} executionLabel={v.language?.name ?? "Python"} />
      </div>
    </div>
  );
}
