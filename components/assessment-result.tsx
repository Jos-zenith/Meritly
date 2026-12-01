import { PillCard, Section, Tag } from "@/components/ui/kit";
import { COMPETENCY_LABELS } from "@/lib/tasks/catalog";
import type { DeterministicGrade, FeedbackReport } from "@/lib/assessment/types";
import { caseMessage } from "@/lib/assessment/feedback";
import { capFor, PROFICIENCY } from "@/lib/evidence/model";
import { LevelLegend } from "@/components/level-legend";

/** The level a passed assessment counts at (evidence engine caps), with the reason when capped. */
export function LevelTag({ assessment, competency }: { assessment: string; competency: string }) {
  const lvl = capFor(assessment, competency);
  if (!lvl) return <Tag tone="stale" title="This assessment does not evidence this competency under the current mapping.">Not counted</Tag>;
  const name = PROFICIENCY.levels[String(lvl)].name;
  return <Tag tone="teal" solid title={lvl < 2 ? "This assessment can evidence at most L1 for this competency (foundation difficulty or narrow coverage)." : undefined}>L{lvl} {name}</Tag>;
}

/** Dimension breakdown of a deterministic grade (server component; student-safe data only). */
export function DimensionBreakdown({ g }: { g: DeterministicGrade }) {
  return (
    <Section title="Score by dimension" kicker={`Grading ${g.grading_version} · weights fixed per version`}>
      <div className="grid gap-3">
        {g.dimensions.map((d) => ({ ...d, pct: Math.round(d.score * 100) })).map((d) => (
          <div key={d.id} className="grid grid-cols-1 items-center gap-3 rounded-[24px] bg-white px-6 py-3 md:grid-cols-[16rem_1fr_6rem]">
            <span className="font-semibold">{d.label} <span className="text-xs font-normal text-ink-soft">· {Math.round(d.weight * 100)}%</span></span>
            <div className="h-3 overflow-hidden rounded-full bg-peach-deep" role="img" aria-label={`${d.label}: ${d.pct} of 100`}>
              <div className={d.pct >= 80 ? "h-full bg-teal" : d.pct >= 50 ? "h-full bg-amber" : "h-full bg-orange"} style={{ width: `${d.pct}%` }} />
            </div>
            <span className="mono text-right text-sm">{d.pct}/100 <span className="text-ink-soft">({d.earned}/{d.possible} pts)</span></span>
          </div>
        ))}
      </div>
    </Section>
  );
}

export function FeedbackPanel({ f }: { f: FeedbackReport }) {
  return (
    <Section title="Feedback" kicker="From the hidden tests, not an AI">
      <p className="mb-6 max-w-3xl">{f.summary}</p>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <PillCard tone="teal" size="sm" className="px-7 py-6 text-sm">
          <p className="card-title mb-2 font-semibold">What worked</p>
          {f.worked.length ? <ul className="grid list-disc gap-1 pl-5">{f.worked.map((w) => <li key={w}>{w}</li>)}</ul> : <p className="text-ink-soft">No check passed on every hidden variant yet.</p>}
        </PillCard>
        <PillCard tone="orange" size="sm" className="px-7 py-6 text-sm">
          <p className="card-title mb-2 font-semibold">What to fix</p>
          {f.failed.length ? <ul className="grid gap-2">{f.failed.map((x) => <li key={x.case}><b>{x.case}.</b> {x.message}</li>)}</ul> : <p className="text-ink-soft">Nothing: every check passed.</p>}
        </PillCard>
      </div>
      {f.next.length > 0 && (
        <div className="mt-6 text-sm">
          <p className="eyebrow mb-2 text-ink">Next</p>
          <ul className="grid list-disc gap-1 pl-5">{f.next.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}
    </Section>
  );
}

export function CaseList({ g }: { g: DeterministicGrade }) {
  return (
    <Section title="Hidden checks" kicker={`${g.cases.filter((c) => c.status === "pass").length} of ${g.cases.length} passed on every variant`}>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {g.cases.map((c) => {
          const tone = c.status === "pass" ? "teal" : c.status === "skipped" ? "stale" : "orange";
          return (
            <PillCard key={c.id} tone={tone} size="sm" className="px-7 py-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="card-title font-semibold">{c.title}</p>
                <Tag tone={tone} solid>{c.status === "pass" ? "Pass" : c.status === "skipped" ? "Not run" : "Fail"}</Tag>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {c.runs.map((r, i) => <span key={i} className={`tag mono text-xs ${r.verdict === "pass" ? "tone-teal" : "tone-orange"}`}>variant {i + 1} {r.verdict === "pass" ? "✓" : "✗"}</span>)}
                <Tag tone="ink" className="text-xs">{c.category.replace("_", " ")}</Tag>
                {c.optional && <Tag tone="stale" className="text-xs">optional</Tag>}
              </div>
              {c.status === "fail" && <p className="mt-3 rounded-[18px] bg-peach px-4 py-3 text-sm">{caseMessage(c)}</p>}
            </PillCard>
          );
        })}
      </div>
    </Section>
  );
}

export function CompetencyOutcomes({ g, evidence }: { g: DeterministicGrade; evidence: { competency: string; reason?: string | null }[] }) {
  return (
    <Section title="Competency impact" kicker="Evidence ledger (append-only)">
      <div className="grid gap-3">
        {g.competencies.map((c) => {
          const row = evidence.find((e) => e.competency === c.competency);
          return (
            <div key={c.competency} className="flex flex-wrap items-center gap-3 rounded-full bg-white px-6 py-3">
              <span className="w-64 font-semibold">{COMPETENCY_LABELS[c.competency] ?? c.competency}</span>
              {c.outcome === "passed" && <LevelTag assessment={g.assessment_id} competency={c.competency} />}
              {c.outcome === "failed" && <Tag tone="orange" solid>Not yet demonstrated</Tag>}
              {c.outcome === "not_assessed" && <Tag tone="stale">Not assessed by this attempt</Tag>}
              <span className="text-sm text-ink-soft">{row?.reason ?? `checks: ${c.cases.join(", ")}`}</span>
            </div>
          );
        })}
      </div>
      <LevelLegend className="mt-4" compact />
      <p className="mt-4 text-sm text-ink-soft">A competency counts only when every hidden check that tests it passes on every variant, and at most at the level this assessment can evidence for it (difficulty and coverage caps). The overall percentage is never converted into a level.</p>
    </Section>
  );
}
