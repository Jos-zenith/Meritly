import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { AiLabel, ButtonLink, DetLabel, Notice, PageHeader, PillCard, Section, Tag } from "@/components/ui/kit";
import { ResultTable } from "@/components/result-table";
import { DefendButton } from "@/components/defend-button";
import { A1, COMPETENCY_LABELS, SQL_TASKS, T3 } from "@/lib/tasks/catalog";
import type { SqlGrading, TestResult } from "@/lib/grader/harness";
import type { AuditGrading, WritingGrading } from "@/lib/services/actions";
import { cn, fmtDate } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function Results({ params }: { params: Promise<{ submissionId: string }> }) {
  const { submissionId } = await params;
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const sub = await repo.getSubmission(submissionId);
  if (!sub || sub.user_id !== viewer.userId || !sub.grading) notFound();
  const evidence = (await repo.listEvidence(sub.user_id)).filter((e) => e.source_submission === sub.id);

  if (sub.kind === "writing") return <WritingResult g={sub.grading as WritingGrading} text={sub.answer} evidence={evidence} />;
  if (sub.kind === "audit") return <AuditResult g={sub.grading as AuditGrading} evidence={evidence} />;
  if (sub.kind === "taste") return <Notice title="Taste task">See <Link className="underline" href="/discover">Discover</Link> for your role ranking.</Notice>;

  const g = sub.grading as SqlGrading;
  const task = SQL_TASKS[g.task_id];
  const failed = g.tests.filter((t) => t.status === "fail" || t.status === "error");
  const brief = (sub.meta as { brief?: { title: string } }).brief;
  const allPass = !failed.length && !g.guard_error;
  return (
    <div>
      <PageHeader eyebrow={`${brief ? "Generated project · " : ""}${task.title} · ${fmtDate(sub.created_at)} · dataset #${g.variant_seed}`} title={<><span className={allPass ? "text-teal-ink" : "text-orange-ink"}>{g.passed} of {g.total}</span> hidden tests passed</>}
        lead={<>Your query ran on 3 datasets you never saw (seeds {g.hidden_seeds.join(", ")}). Each test switches on one trap, so a failure points at one specific rule.</>}>
        <div className="flex flex-wrap gap-2"><DetLabel /><Tag tone="ink">{g.engine_version}</Tag>{brief && <Tag tone="amber">{brief.title}</Tag>}</div>
      </PageHeader>

      {g.guard_error && <Notice tone="orange" title="Query not run" className="mb-10">{g.guard_error}</Notice>}

      <Section title="Per-test results" kicker="Hidden tests">
        <div className="grid gap-6 md:grid-cols-2">
          {g.tests.map((t) => <TestCard key={t.id} t={t} />)}
        </div>
      </Section>

      <Section title="Competency impact" kicker="Evidence ledger (append-only)">
        <div className="grid gap-3">
          {g.competencies.map((c) => {
            const row = evidence.find((e) => e.competency === c.competency);
            return (
              <div key={c.competency} className="flex flex-wrap items-center gap-3 rounded-full bg-white px-6 py-3">
                <span className="w-64 font-semibold">{COMPETENCY_LABELS[c.competency] ?? c.competency}</span>
                {c.outcome === "passed" && <Tag tone="teal" solid>L2 Applied</Tag>}
                {c.outcome === "failed" && <Tag tone="orange" solid>Demonstrated weakness</Tag>}
                {c.outcome === "skipped" && <Tag tone="stale">Not attempted (stays unassessed)</Tag>}
                <span className="text-sm text-ink-soft">{row?.reason ?? `tests: ${c.tests.join(", ")}`}</span>
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Why this score" kicker="Traceability">
        <div className="grid gap-6 md:grid-cols-2">
          <PillCard tone="teal" size="sm" className="px-7 py-6 text-sm">
            <p className="card-title mb-2 font-semibold">Deterministic: everything on this page</p>
            <p className="text-ink-soft">The expected answers come from a TypeScript oracle that never runs SQL. Comparison ignores row order and column case, with a 0.01 tolerance. A competency reaches L2 only when <b>every</b> hidden test tagged with it passes on all 3 datasets. Diagnosis hints come from matching your result against known-mistake signatures, not from an AI.</p>
          </PillCard>
          <PillCard tone="purple" size="sm" className="px-7 py-6 text-sm">
            <p className="card-title mb-2 font-semibold">AI-assessed: nothing yet</p>
            <p className="text-ink-soft">The viva is the AI-assessed step: it quotes your query back to you and asks you to defend it. Passing it (≥ 12/18, confidence not low) moves your L2 competencies from this submission to L3.</p>
          </PillCard>
        </div>
      </Section>

      <div className="flex flex-wrap items-center gap-4">
        {allPass ? (
          <DefendButton submissionId={sub.id} readOnly={viewer.readOnly} primary />
        ) : (
          <>
            <ButtonLink href={`/assess/${task.id}`} size="lg">Fix it: retry on a fresh dataset</ButtonLink>
            <DefendButton submissionId={sub.id} readOnly={viewer.readOnly} />
          </>
        )}
        <Link href="/gaps" className="text-sm underline underline-offset-4">See your gap map</Link>
      </div>
    </div>
  );
}

function TestCard({ t }: { t: TestResult }) {
  const tone = t.status === "pass" ? "teal" : t.status === "skipped" ? "stale" : "orange";
  return (
    <PillCard tone={tone} size="sm" className="px-7 py-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="card-title font-semibold">{t.title}</p>
        <Tag tone={tone} solid>{t.status === "pass" ? "Pass" : t.status === "skipped" ? "Skipped" : t.status === "error" ? "Error" : "Fail"}</Tag>
      </div>
      <p className="mt-1 text-sm text-ink-soft">{t.checks}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {t.seeds.map((s) => <span key={s.seed} className={cn("tag mono text-xs", s.pass ? "tone-teal" : "tone-orange")}>#{s.seed} {s.pass ? "✓" : "✗"}</span>)}
        {t.competencies.map((c) => <Tag key={c} tone="ink" className="text-xs">{COMPETENCY_LABELS[c] ?? c}</Tag>)}
      </div>
      {t.diagnosis_hint && (
        <p className="mt-3 rounded-[18px] bg-peach px-4 py-3 text-sm">
          <b>{t.hint_source === "signature" ? "Diagnosis (exact signature match): " : "Diagnosis: "}</b>{t.diagnosis_hint}
        </p>
      )}
      {t.status !== "pass" && t.status !== "skipped" && t.expected_sample && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-ink-soft underline underline-offset-4">Expected vs your result (first rows, one hidden dataset)</summary>
          <div className="mt-3 grid gap-3">
            <ResultTable columns={t.expected_sample.columns} rows={t.expected_sample.rows} caption="Expected" max={6} />
            {t.got_sample && <ResultTable columns={t.got_sample.columns} rows={t.got_sample.rows} caption="Yours" max={6} />}
          </div>
        </details>
      )}
    </PillCard>
  );
}

function WritingResult({ g, text, evidence }: { g: WritingGrading; text: string; evidence: { competency: string; level: number; outcome: string; confidence: string }[] }) {
  return (
    <div>
      <PageHeader eyebrow={`${T3.title} · ${fmtDate(g.graded_at)}`} title={g.status === "graded" ? <>{g.total} / {g.max} <span className="text-purple-ink">on the rubric</span></> : "Saved, not yet scored"} lead={g.facts.headline}>
        <div className="flex flex-wrap gap-2"><AiLabel />{g.confidence === "low" && <Tag tone="orange" solid>Needs human review</Tag>}<Tag tone="teal">{g.word_count} words (rule-checked)</Tag></div>
      </PageHeader>
      {g.status === "ai_unavailable" && <Notice tone="amber" title="AI scoring is unavailable" className="mb-10">{g.unavailable_reason} Your note is saved. No evidence was recorded, because only verified scores move the ladder.</Notice>}
      {g.reasons && g.reasons.length > 0 && <Notice tone="orange" title="Why this needs human review" className="mb-10">{g.reasons.join(" ")} Evidence was recorded with low confidence, so it does not raise your level.</Notice>}
      {g.criteria && (
        <Section title="Rubric" kicker="0–2 per criterion · lower of two independent judgements">
          <div className="grid gap-4">
            {g.criteria.map((c) => (
              <div key={c.id} className="rounded-[28px] bg-white px-6 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold">{c.label}</span>
                  <Tag tone={c.score === 2 ? "teal" : c.score === 1 ? "amber" : "orange"} solid>{c.score === null ? "discarded" : `${c.score}/2`}</Tag>
                  <span className="mono text-xs text-ink-soft">runs: {c.scores.map((s) => s ?? "–").join(" / ")}</span>
                  <Tag tone="ink" className="text-xs">{COMPETENCY_LABELS[c.competency]}</Tag>
                </div>
                {c.deterministic_override && <p className="mt-1 text-sm text-orange-ink">{c.deterministic_override}</p>}
                {c.quote_failed && <p className="mt-1 text-sm text-orange-ink">A quoted piece of evidence was not in your text, so that judgement was discarded.</p>}
                {c.evidence_quotes.length > 0 && <p className="mt-2 text-sm">Quoted from you: {c.evidence_quotes.map((q, i) => <q key={i} className="mr-2 italic">{q}</q>)}</p>}
                <p className="mt-1 text-sm text-ink-soft">{c.rationale}</p>
              </div>
            ))}
          </div>
          {g.language_quality && <p className="mt-4 text-sm text-ink-soft">Language quality (reported separately, never lowers the scores above): {g.language_quality.score}/2. {g.language_quality.note}</p>}
        </Section>
      )}
      <Section title="Competency impact" kicker="Evidence ledger">
        <div className="flex flex-wrap gap-2">
          {evidence.map((e) => <Tag key={e.competency} tone={e.outcome === "passed" && e.confidence !== "low" ? "teal" : "orange"} solid>{COMPETENCY_LABELS[e.competency]}: {e.outcome === "passed" ? (e.confidence === "low" ? "held for review" : "L2 Applied") : "not yet"}</Tag>)}
          {!evidence.length && <span className="text-ink-soft">No evidence recorded.</span>}
        </div>
      </Section>
      <details className="mb-10 text-sm"><summary className="cursor-pointer underline underline-offset-4">Your note</summary><p className="mt-3 whitespace-pre-wrap rounded-[24px] bg-white p-5">{text}</p></details>
      <ButtonLink href="/roadmap" size="lg">See what to do next</ButtonLink>
    </div>
  );
}

function AuditResult({ g, evidence }: { g: AuditGrading; evidence: { competency: string }[] }) {
  const fixed = g.defects.filter((d) => d.fixed).length;
  const unaided = g.defects.filter((d) => d.found_unaided).length;
  return (
    <div>
      <PageHeader eyebrow={`${A1.title} · ${fmtDate(g.graded_at)}`} title={<>{fixed} of 3 defects fixed, <span className="text-orange-ink">{unaided} found unaided</span></>} lead={g.rule}>
        <div className="flex flex-wrap gap-2"><DetLabel />{g.ai_verified ? <Tag tone="purple" solid>AI-verified ✓</Tag> : <Tag tone="stale">Not AI-verified yet</Tag>}</div>
      </PageHeader>
      <div className="mb-14 grid gap-6 md:grid-cols-3">
        {g.defects.map((d) => (
          <PillCard key={d.id} tone={d.fixed ? "teal" : "orange"} size="md" className="px-8 py-9 text-center">
            <p className="eyebrow">{d.id}</p>
            <p className="display card-title mt-1 text-2xl">{d.title}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-1">
              <Tag tone={d.found ? "teal" : "orange"}>{d.found ? (d.found_unaided ? "Found unaided" : "Found after hint") : "Not marked"}</Tag>
              <Tag tone={d.fixed ? "teal" : "orange"}>{d.fixed ? "Fixed (witness passes)" : "Witness still fails"}</Tag>
            </div>
            <p className="mt-3 text-xs text-ink-soft">Witness datasets: {d.witness_seeds.map((s) => `#${s.seed} ${s.pass ? "✓" : "✗"}`).join(" · ") || "not run"}</p>
            {d.explanation && <p className="mt-3 text-sm">“{d.explanation}”</p>}
            {d.explanation_score !== null && <p className="mt-1 text-xs text-purple-ink">Explanation: {d.explanation_score}/2 (AI-assessed)</p>}
          </PillCard>
        ))}
      </div>
      {g.explanation_note && <Notice tone="amber" className="mb-10">{g.explanation_note}</Notice>}
      <p className="mb-8 text-sm text-ink-soft">A witness dataset is built so that only that one defect changes the output, which is why “fixed” is fully deterministic. Explanations are scored by an LLM only on whether they state the correct consequence; they don&apos;t affect the AI-verified badge.</p>
      {evidence.length > 0 && <p className="mb-8 text-sm">AI-verified badge added for: {evidence.map((e) => COMPETENCY_LABELS[e.competency]).join(", ")}.</p>}
      {g.ai_verified ? <ButtonLink href="/gaps" size="lg">See it on your gap map</ButtonLink> : <ButtonLink href={`/audit/${A1.id}`} size="lg">Try the audit again</ButtonLink>}
    </div>
  );
}
