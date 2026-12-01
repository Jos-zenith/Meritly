import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { PageHeader, Tag, Notice, AiLabel, DetLabel, PillCard } from "@/components/ui/kit";
import { SqlWorkspace } from "@/components/sql-workspace";
import { WritingWorkspace } from "@/components/writing-workspace";
import { SQL_TASKS, T2, T3 } from "@/lib/tasks/catalog";
import { issueAttempt } from "@/lib/services/attempts";
import { gradable } from "@/lib/assessment/private/quickkart";
import { visibleExpected, visibleTables } from "@/lib/grader/harness";
import { schemaWithSamples, t2VisibleOutput } from "@/lib/services/workspace";
import { t3Facts } from "@/lib/tasks/t3-facts";
import { visibleDataset, SqlGrading } from "@/lib/grader/harness";
import { fmtDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

type Brief = { title: string; scenario: string; brief: string; deliverable: string };

export default async function TaskPage({ params, searchParams }: { params: Promise<{ taskId: string }>; searchParams: Promise<{ project?: string }> }) {
  const { taskId } = await params;
  const { project } = await searchParams;
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");

  if (taskId === T3.id) {
    const subs = await repo.listSubmissions(profile.id);
    const t2 = subs.find((s) => s.task_id === T2.id && s.grading);
    if (!t2) redirect(`/assess/${T2.id}`);
    const facts = t3Facts(visibleDataset(t2.variant_seed ?? 1));
    const g = t2.grading as SqlGrading;
    return (
      <div>
        <PageHeader eyebrow={`T3 · writing · ${T3.est_minutes} min`} title="Explain it to the ops head" lead={<>{facts.headline} Write at most {T3.maxWords} words for QuickKart&apos;s ops head: what drove it, the numbers behind it, one caveat, and what to do next.</>}>
          <div className="flex flex-wrap gap-2"><AiLabel /><Tag tone="ink">Word limit checked by rule</Tag></div>
        </PageHeader>
        <WritingWorkspace t2SubmissionId={t2.id} t2Date={fmtDate(t2.created_at)} t2Passed={`${g.passed}/${g.total}`} t2Output={await t2VisibleOutput(t2)} categories={facts.by_category} maxWords={T3.maxWords} readOnly={viewer.readOnly} />
      </div>
    );
  }

  const task = SQL_TASKS[taskId];
  if (!task) notFound();
  let brief: Brief | null = null;
  let briefSource: string | null = null;
  let projectRef: { id: string; variant_seed: number } | null = null;
  if (project) {
    const p = await repo.getSubmission(project);
    if (!p || p.user_id !== profile.id || p.kind !== "project" || p.variant_seed === null) notFound();
    projectRef = { id: p.id, variant_seed: p.variant_seed };
    brief = (p.meta as { brief: Brief }).brief;
    briefSource = (p.meta as { brief_source?: string }).brief_source ?? null;
  }
  // Server-issued attempt (reused while open): the visible seed is shown, hidden seeds never leave the server.
  const attempt = viewer.readOnly ? null : await issueAttempt(repo, profile.id, task.id, projectRef);
  const seed = attempt?.variant_seed ?? projectRef?.variant_seed ?? 1;

  return (
    <div>
      <PageHeader eyebrow={`${task.id.slice(0, 2).toUpperCase()} · SQL · ${task.est_minutes} min · dataset #${seed}`} title={brief?.title ?? task.title} lead={brief ? <>{brief.scenario} {brief.brief}</> : task.brief.join(" ")}>
        <div className="flex flex-wrap gap-2">
          <DetLabel />
          <Tag tone="ink">{task.hiddenTestCount} hidden tests × 3 unseen datasets</Tag>
          {brief && (briefSource === "llm" ? <AiLabel /> : <Tag tone="teal">Template brief</Tag>)}
          {brief && <Tag tone="amber">Generated project</Tag>}
        </div>
      </PageHeader>
      {brief && <PillCard tone="amber" size="sm" className="mb-10 px-7 py-4 text-sm"><b>Deliverable:</b> {brief.deliverable} Same rules and hidden tests as {task.title}, on a brand-new dataset.</PillCard>}
      {viewer.readOnly && <Notice tone="ink" className="mb-8">You are browsing Priya&apos;s read-only account. <Link className="underline" href="/onboarding">Start your own</Link> to submit.</Notice>}
      <SqlWorkspace taskId={task.id} seed={seed} attemptId={attempt?.id ?? ""} schema={schemaWithSamples(seed)} readOnly={viewer.readOnly} projectId={project} visibleExpected={visibleExpected(gradable(task.id), seed)} visibleTables={visibleTables(seed)} />
    </div>
  );
}
