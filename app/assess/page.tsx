import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { ButtonLink, CardTitle, PageHeader, PillCard, Section, StaggerGrid, Tag, TagRow, Notice } from "@/components/ui/kit";
import { GenerateProject } from "@/components/generate-project";
import { A1, COMPETENCY_LABELS, T1, T2, T3 } from "@/lib/tasks/catalog";
import { ROLE_LABELS } from "@/lib/market/types";
import { fmtDate } from "@/lib/ui";
import type { SqlGrading } from "@/lib/grader/harness";
import { codeAssessments } from "@/lib/assessment/registry";
import { competencyLabel } from "@/lib/evidence/model";
import type { DeterministicGrade } from "@/lib/assessment/types";

export default async function AssessHub() {
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const subs = await repo.listSubmissions(profile.id);
  const graded = subs.filter((s) => s.grading && s.kind !== "taste");
  const projects = subs.filter((s) => s.kind === "project" && !s.grading);
  const last = (taskId: string) => graded.find((s) => s.task_id === taskId);
  const hasT2 = !!last(T2.id);

  const cards = [
    { task: T1, tone: "teal" as const, href: `/assess/${T1.id}` },
    { task: T2, tone: "orange" as const, href: `/assess/${T2.id}` },
    { task: T3, tone: "purple" as const, href: hasT2 ? `/assess/${T3.id}` : `/assess/${T2.id}`, locked: !hasT2 },
    { task: A1, tone: "ink" as const, href: `/audit/${A1.id}` },
  ];

  return (
    <div>
      <PageHeader eyebrow="Work samples · Data Analyst pathway" title="Do the work. Get graded on data you haven't seen." lead="Each task takes 5–12 minutes on QuickKart's messy order data. Run checks your query on the visible dataset; Submit grades it with hidden tests on 3 unseen datasets." />
      {profile.target_role && profile.target_role !== "data_analyst" && (
        <Notice tone="amber" title={`Your target is ${ROLE_LABELS[profile.target_role as keyof typeof ROLE_LABELS]}`} className="mb-12">
          {codeAssessments().some((v) => v.pathway === profile.target_role)
            ? <>Your pathway&apos;s practical assessment is in <a className="underline" href="#code-assessments">Code assessments</a> below. The SQL tasks are optional for you: SQL appears in many tech job descriptions.</>
            : <>Meritly has no graded assessment for this pathway yet. Your <Link className="underline" href={`/market/${profile.target_role}`}>market map</Link> and <Link className="underline" href="/roadmap">roadmap</Link> still apply; the SQL tasks below are optional.</>}
        </Notice>
      )}
      <StaggerGrid cols={2}>
        {cards.map(({ task, tone, href, locked }) => {
          const s = last(task.id);
          const g = s?.grading as (SqlGrading & { total?: number; passed?: number }) | null;
          return (
            <PillCard key={task.id} tone={tone} href={href} className="flex min-h-[290px] flex-col items-center justify-between px-10 py-12 text-center">
              <div>
                <p className="eyebrow mb-2">{task.kind === "sql" ? "SQL" : task.kind === "writing" ? "Writing" : "AI-output audit"} · {task.est_minutes} min</p>
                <CardTitle as="h2">{task.title}</CardTitle>
                <p className="mt-2 text-ink-soft">{task.short}</p>
                {locked && <p className="mt-2 text-sm text-orange-ink">Needs a T2 submission first: it uses your own numbers.</p>}
              </div>
              <div className="mt-6 grid gap-2">
                <TagRow>{task.competencies.slice(0, 3).map((c) => <Tag key={c} tone={tone}>{COMPETENCY_LABELS[c] ?? c}</Tag>)}</TagRow>
                {s && <p className="text-xs text-ink-soft">Last attempt {fmtDate(s.created_at)}{g?.kind === "sql" ? ` · ${g.passed}/${g.total} hidden tests` : ""}</p>}
              </div>
            </PillCard>
          );
        })}
      </StaggerGrid>

      <Section kicker="Backend and AI/ML pathways" title={<span id="code-assessments">Code assessments</span>} className="mt-24">
        <p className="mb-6 max-w-2xl text-ink-soft">Python work samples run in an isolated sandbox against hidden test sessions generated for your attempt. Scores come only from executing your code; each result names exactly which competencies it tested.</p>
        <StaggerGrid cols={2}>
          {codeAssessments().map((v, i) => {
            const s = graded.find((x) => x.task_id === v.assessment_id);
            const g = (s?.grading as { assessment?: DeterministicGrade } | null)?.assessment;
            return (
              <PillCard key={v.assessment_id} tone={i % 2 ? "purple" : "teal"} href={`/assess/code/${v.assessment_id}`} className="flex min-h-[260px] flex-col items-center justify-between px-10 py-12 text-center">
                <div>
                  <p className="eyebrow mb-2">{v.pathway === "backend_dev" ? "Backend" : "AI/ML"} · Python · {v.time_minutes} min</p>
                  <CardTitle>{v.title}</CardTitle>
                  <p className="mt-2 text-ink-soft">{v.objective}</p>
                </div>
                <div className="mt-6 grid gap-2">
                  <TagRow>{v.competencies.slice(0, 3).map((c) => <Tag key={c} tone={i % 2 ? "purple" : "teal"}>{COMPETENCY_LABELS[c] ?? competencyLabel(c)}</Tag>)}</TagRow>
                  {g && <p className="text-xs text-ink-soft">Last attempt {fmtDate(s!.created_at)} · {g.score}/100</p>}
                </div>
              </PillCard>
            );
          })}
        </StaggerGrid>
      </Section>

      <Section kicker="Discover practical projects" title="Generate a project" className="mt-24">
        <p className="mb-6 max-w-2xl text-ink-soft">A fresh seeded QuickKart dataset plus a short brief aimed at your weakest high-weight competency. It is graded by the same hidden-test harness, so finishing it produces evidence, not a checkbox.</p>
        <GenerateProject readOnly={viewer.readOnly} />
        {projects.length > 0 && (
          <ul className="mt-6 grid gap-2 text-sm">
            {projects.slice(0, 5).map((p) => {
              const brief = (p.meta as { brief?: { title: string } }).brief;
              return <li key={p.id}><Link className="underline underline-offset-4" href={`/assess/${p.task_id}?project=${p.id}`}>{brief?.title ?? "Project"}</Link> <span className="text-ink-soft">· {fmtDate(p.created_at)}</span></li>;
            })}
          </ul>
        )}
      </Section>

      {graded.length > 0 && (
        <Section kicker="Track progress" title="Your submissions">
          <ul className="grid gap-2">
            {graded.slice(0, 12).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-full bg-white px-5 py-2 text-sm">
                <Link href={`/results/${s.id}`} className="font-semibold underline underline-offset-4">{[T1, T2, T3, A1].find((t) => t.id === s.task_id)?.title ?? codeAssessments().find((v) => v.assessment_id === s.task_id)?.title ?? s.task_id}</Link>
                {s.kind === "project" && <Tag tone="amber">project</Tag>}
                <span className="text-ink-soft">{fmtDate(s.created_at)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!graded.length && <div className="mt-16 flex justify-center"><ButtonLink href={`/assess/${T1.id}`} size="lg">Start with T1</ButtonLink></div>}
    </div>
  );
}
