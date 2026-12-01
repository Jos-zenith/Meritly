import { notFound } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { AiLabel, PageHeader, Tag } from "@/components/ui/kit";
import { VivaChat } from "@/components/viva-chat";
import { SQL_TASKS } from "@/lib/tasks/catalog";
import type { SqlGrading } from "@/lib/grader/harness";
import { fmtDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function VivaPage({ params, searchParams }: { params: Promise<{ submissionId: string }>; searchParams: Promise<{ v?: string }> }) {
  const { submissionId } = await params;
  const { v } = await searchParams;
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const sub = await repo.getSubmission(submissionId);
  if (!sub || sub.user_id !== viewer.userId) notFound();
  const vivas = (await repo.listVivas(sub.user_id)).filter((x) => x.submission_id === sub.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const viva = (v && vivas.find((x) => x.id === v)) || vivas[0];
  const g = sub.grading as SqlGrading;
  const legacy = !!viva && viva.turns.length > 0 && !viva.turns[0].version;
  const task = SQL_TASKS[sub.task_id];
  return (
    <div>
      <PageHeader eyebrow={`Defend your work · ${task?.title} · submitted ${fmtDate(sub.created_at)}`} title={legacy ? "Three questions about your own query" : "Questions about your own work"} lead={legacy ? "Each question quotes a line you wrote and changes one thing: a constraint, an input, or a test you failed. Answer in your own words; there's no time limit." : "Each question quotes a line you wrote. It starts where your work needs explaining (a check you failed, or what your code does) and adapts: strong answers go deeper, partial ones get one follow-up, unclear ones are asked again more simply. About four answers; no time limit."}>
        <div className="flex flex-wrap gap-2"><AiLabel /><Tag tone="ink" className="max-w-full whitespace-normal">{legacy ? "Pass: ≥ 12/18 with no low-confidence turn → L3 Defended" : "Pass: ≥ 67% technical, no answer held for review → counts towards L3 once a reviewer accepts it"}</Tag><Tag tone="teal">{g?.passed}/{g?.total} hidden tests on this submission</Tag></div>
      </PageHeader>
      {viva ? <VivaChat vivaId={viva.id} submission={sub.answer} initialTurns={viva.turns} initialResult={viva.result as never} readOnly={viewer.readOnly} /> : <p className="text-ink-soft">No viva yet for this submission. Start one from the results page.</p>}
    </div>
  );
}
