import Link from "next/link";
import { getViewer, repoFor } from "@/lib/db";
import { AiLabel, ButtonLink, CardTitle, DetLabel, Notice, PageHeader, PillCard, Section, StaggerGrid, Tag, TagRow } from "@/components/ui/kit";
import { TasteTasks } from "@/components/taste-tasks";
import { jdsFor, latestSnapshot } from "@/lib/services/market";
import { ROLE_LABELS, ROLES, Role } from "@/lib/market/types";
import { rankRoles, TASTE_BACKEND, TASTE_ML, TASTE_SQL } from "@/lib/tasks/taste";
import { phraseTaste } from "@/lib/llm/prompts/phrasing";
import { LlmUnavailable } from "@/lib/llm/client";
import { fmtDate, ROLE_TONE } from "@/lib/ui";
import { isBlurb } from "@/lib/market/normalise";

export const dynamic = "force-dynamic";

const TASTE_ROLE: Record<string, Role> = { taste_data: "data_analyst", taste_backend: "backend_dev", taste_ml: "ml_engineer" };

export default async function Discover() {
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  const subs = profile ? (await repo.listSubmissions(profile.id)).filter((s) => s.kind === "taste") : [];
  const perf: Partial<Record<Role, number>> = {};
  for (const s of [...subs].reverse()) perf[TASTE_ROLE[s.task_id]] = (s.grading as { score: number }).score;
  const ranked = rankRoles(perf, profile?.interests ?? [], ROLE_LABELS as Record<Role, string>);
  const tried = Object.keys(perf).length;

  let phrased: { recommendations: { role: string; reason: string }[]; next_step: string } | null = null;
  let phraseNote: string | null = null;
  if (tried > 0) {
    try { phrased = (await phraseTaste(ranked, profile?.interests ?? [], viewer.readOnly ? null : viewer.userId)).data; }
    catch (e) { if (!(e instanceof LlmUnavailable)) throw e; phraseNote = e.message; }
  }

  const cards = ROLES.map((role) => {
    const snap = latestSnapshot(role);
    const jds = jdsFor(role);
    const salary = jds.map((j) => j.extraction.salary_text).filter((x): x is string => !!x && /\d/.test(x)).slice(0, 2);
    const resp = jds.flatMap((j) => j.extraction.responsibilities.filter((x) => !isBlurb(x)).slice(0, 1)).filter((x) => x.length > 25 && x.length < 120).slice(0, 3);
    return { role, snap, salary, resp, rank: ranked.find((r) => r.role === role)! };
  });

  return (
    <div>
      <PageHeader eyebrow="Discover career paths" title="Not sure yet? Try the work before you pick the role." lead="Three 4-minute taste tasks, one per role, graded by plain code. Your result and your interests rank the roles: 0.6 × how you did + 0.4 × interest match.">
        <div className="flex flex-wrap gap-2"><DetLabel /><Tag tone="ink">Role cards built from scraped JDs</Tag></div>
      </PageHeader>

      {tried > 0 && (
        <PillCard tone={ROLE_TONE[ranked[0].role]} size="md" className="mb-16 px-9 py-10">
          <p className="eyebrow mb-2">Your ranking ({tried} of 3 taste tasks done)</p>
          <ol className="grid gap-3">
            {ranked.slice(0, 2).map((r, i) => (
              <li key={r.role}>
                <p className="display card-title text-2xl">{i + 1}. {r.label} <span className="mono text-base text-ink-soft">score {r.score}</span></p>
                <p className="text-ink-soft">{phrased?.recommendations[i]?.reason ?? `${r.detail}.`}</p>
              </li>
            ))}
          </ol>
          <p className="mt-4 font-medium">{phrased?.next_step ?? (ranked[0].role === "data_analyst" ? "Next: try T1 in the Data Analyst pathway; it produces real evidence." : `Next: open the ${ranked[0].label} market map and roadmap.`)}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">{phrased ? <AiLabel /> : <Tag tone="teal">Template phrasing</Tag>}<span className="text-ink-soft">Ranking itself is deterministic: {ranked.map((r) => `${r.label} ${r.score}`).join(" · ")}</span></div>
          {phraseNote && <p className="mt-1 text-xs text-ink-soft">{phraseNote}</p>}
          <div className="mt-6 flex flex-wrap gap-3">
            <ButtonLink href={ranked[0].role === "data_analyst" ? "/assess" : `/market/${ranked[0].role}`}>Go with {ranked[0].label}</ButtonLink>
          </div>
        </PillCard>
      )}

      <StaggerGrid cols={2}>
        {cards.map(({ role, snap, salary, resp, rank }) => (
          <PillCard key={role} tone={ROLE_TONE[role]} href={`/market/${role}`} className="flex min-h-[330px] flex-col items-center justify-between px-10 py-12 text-center">
            <div>
              <CardTitle>{ROLE_LABELS[role]}</CardTitle>
              <p className="mt-2 text-sm text-ink-soft">{snap?.jd_count ?? 0} fresher JDs · {fmtDate(snap?.date_range?.from)} – {fmtDate(snap?.date_range?.to)}</p>
              {resp.length > 0 && <p className="mx-auto mt-3 max-w-[22rem] text-sm"><b>A day in the role:</b> {resp.join(" · ")}</p>}
              {salary.length > 0 && <p className="mt-2 text-xs text-ink-soft">Salary text in JDs: {salary.join(" | ")}</p>}
            </div>
            <div className="mt-5 grid gap-2">
              <TagRow>{snap?.weights.slice(0, 4).map((w) => <Tag key={w.skill} tone={ROLE_TONE[role]}>{w.label}</Tag>)}</TagRow>
              <p className="text-xs text-ink-soft">{rank.performance === null ? (role === "frontend_fullstack" ? "No taste task yet" : "Taste task not tried") : `Your taste task: ${rank.performance}/100`} · interest match {rank.interest}%{role === "data_analyst" ? " · full graded pathway" : " · market map + roadmap"}</p>
            </div>
          </PillCard>
        ))}
      </StaggerGrid>

      <Section title="Taste tasks" kicker="About 4 minutes each" className="mt-24">
        {profile ? (
          viewer.readOnly ? <Notice>Read-only demo. <Link className="underline" href="/onboarding">Start your own</Link> to try these.</Notice> :
          <TasteTasks sql={TASTE_SQL} choice={[TASTE_BACKEND, TASTE_ML]} done={Object.fromEntries(subs.map((s) => [s.task_id, (s.grading as { score: number }).score]))} />
        ) : (
          <Notice title="One quick step first">Create a profile (under a minute) so your results can be saved. <Link className="underline" href="/onboarding?goal=not_sure">Start</Link></Notice>
        )}
      </Section>
    </div>
  );
}
