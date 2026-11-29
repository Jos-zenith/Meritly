import { ButtonLink, CardTitle, PillCard, StaggerGrid, Tag, TagRow } from "@/components/ui/kit";
import { TryAsPriya } from "@/components/session-buttons";
import { latestSnapshot, snapshotsFor } from "@/lib/services/market";
import { ROLES } from "@/lib/market/types";
import { fmtDate } from "@/lib/ui";

export default function Landing() {
  const da = latestSnapshot("data_analyst");
  const total = ROLES.reduce((s, r) => s + (latestSnapshot(r)?.jd_count ?? 0), 0);
  const builds = snapshotsFor("data_analyst").length;
  const steps = [
    { tone: "teal" as const, title: "Real JDs", body: `${total} fresher job descriptions, parsed into a competency graph.`, tags: [`${da?.jd_count ?? 0} Data Analyst`, da?.date_range ? `${fmtDate(da.date_range.from)} → ${fmtDate(da.date_range.to)}` : "snapshot", `${builds} build${builds === 1 ? "" : "s"}`] },
    { tone: "orange" as const, title: "Work sample", body: "A 10-minute SQL task on messy QuickKart data, like the job.", tags: ["Duplicates", "NULLs", "Refunds"] },
    { tone: "ink" as const, title: "Hidden tests", body: "Your query runs on 3 unseen datasets. Each test isolates one trap.", tags: ["sql.js", "Deterministic", "No AI"] },
    { tone: "purple" as const, title: "Defend it", body: "A 3-question viva quotes your own code back to you.", tags: ["L3 Defended", "AI-assessed"] },
    { tone: "amber" as const, title: "Gap map", body: "Unassessed, failed and stale are different states. Claims count as zero.", tags: ["Demonstrated", "Coverage", "Critical"] },
    { tone: "teal" as const, title: "Roadmap", body: "Week by week, sized to your hours. Every item produces evidence.", tags: ["Retests", "Projects", "Prep"] },
  ];
  return (
    <div>
      <section className="mb-20 grid gap-10 md:mb-28">
        <p className="eyebrow">Meritly · Aptitude meets applicability</p>
        <h1 className="display max-w-5xl text-[clamp(2.7rem,7.4vw,6rem)]">
          ChatGPT can tell you you&apos;re ready. <span className="text-orange">Meritly shows you whether you are.</span>
        </h1>
        <p className="max-w-2xl text-xl text-ink-soft">
          Real job descriptions become practical work tasks. We grade what you can actually do, keep the evidence, and show you where you stand, what to do next and what you have proved.
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <ButtonLink href="/onboarding" size="lg">Start</ButtonLink>
          <TryAsPriya />
          <span className="text-sm text-ink-soft">Not sure which role? <a className="underline underline-offset-4" href="/onboarding?goal=not_sure">Start with 3 taste tasks.</a></span>
        </div>
      </section>

      <section aria-labelledby="loop" className="mb-24">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <h2 id="loop" className="display text-[clamp(1.8rem,3.4vw,2.8rem)]">The proof loop, in 20 seconds</h2>
          <p className="max-w-md text-ink-soft">Market signal → competency graph → work sample → hidden tests → evidence ladder → gap map → roadmap → viva → passport.</p>
        </div>
        <StaggerGrid>
          {steps.map((s, i) => (
            <PillCard key={s.title} tone={s.tone} className="flex min-h-[260px] flex-col items-center justify-between px-10 py-12 text-center">
              <div>
                <p className="eyebrow mb-3">Step {i + 1}</p>
                <CardTitle>{s.title}</CardTitle>
                <p className="mx-auto mt-3 max-w-[18rem] text-ink-soft">{s.body}</p>
              </div>
              <TagRow className="mt-6">{s.tags.map((t) => <Tag key={t} tone={s.tone}>{t}</Tag>)}</TagRow>
            </PillCard>
          ))}
        </StaggerGrid>
      </section>

      <section className="grid gap-8 md:grid-cols-2">
        <PillCard tone="teal" size="md" className="px-10 py-10">
          <h3 className="display card-title text-2xl">Deliberately not AI</h3>
          <p className="mt-3 text-ink-soft">SQL grading, defect detection, dataset generation, market weights, evidence levels, readiness numbers and roadmap scheduling are plain, tested code. The same query always gets the same score.</p>
        </PillCard>
        <PillCard tone="purple" size="md" className="px-10 py-10">
          <h3 className="display card-title text-2xl">Where AI helps</h3>
          <p className="mt-3 text-ink-soft">Reading job descriptions, phrasing your roadmap, scoring your written explanation and running your viva, with verbatim-quote checks and two independent judgements. Every AI score is labelled.</p>
        </PillCard>
      </section>
    </div>
  );
}
