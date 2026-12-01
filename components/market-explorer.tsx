"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, CardTitle, FilterBar, PillCard, StaggerGrid, Tag, TagRow } from "@/components/ui/kit";
import type { SkillWeight } from "@/lib/engine/graph";
import { cn, fmtDate, ROLE_TONE } from "@/lib/ui";
import { isBlurb } from "@/lib/market/normalise";
import { SourceLine } from "@/components/source-line";

const ROLE_OPTS = [["data_analyst", "Data Analyst"], ["backend_dev", "Backend Developer"], ["ml_engineer", "AI/ML Engineer"], ["frontend_fullstack", "Frontend / Full Stack"]] as const;

interface JD { id: string; title: string; company: string; location: string; posted_at: string | null; retrieved_at: string; url: string; excerpt: string; method: string; required: string[]; preferred: string[]; salary: string | null; responsibilities: string[] }

const TONES = ["teal", "amber", "ink", "orange", "purple"] as const;

export function MarketExplorer({ role, weights, jds, jdCount, source }: { role: string; weights: SkillWeight[]; jds: JD[]; jdCount: number; source: string }) {
  const router = useRouter();
  const [band, setBand] = useState<"all" | "High" | "Medium" | "Low">("all");
  const [open, setOpen] = useState<string | null>(null);
  const [skillFilter, setSkillFilter] = useState<string>("");
  const [shown, setShown] = useState(6);
  const labels = useMemo(() => new Map(weights.map((w) => [w.skill, w.label])), [weights]);
  const visible = weights.filter((w) => band === "all" || w.band === band).slice(0, 24);
  const jdList = jds.filter((j) => !skillFilter || j.required.includes(skillFilter) || j.preferred.includes(skillFilter));
  const tone = ROLE_TONE[role as keyof typeof ROLE_TONE];

  return (
    <div>
      <FilterBar>
        <select aria-label="Role" className="pill-input pill-select" value={role} onChange={(e) => router.push(`/market/${e.target.value}`)}>
          {ROLE_OPTS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
        </select>
        <select aria-label="Importance" className="pill-input pill-select" value={band} onChange={(e) => setBand(e.target.value as typeof band)}>
          <option value="all">Importance: all</option>
          <option value="High">High (weight ≥ 60)</option>
          <option value="Medium">Medium (30–59)</option>
          <option value="Low">Low (&lt; 30)</option>
        </select>
      </FilterBar>

      <SourceLine text={`Weights below: ${source}`} className="mb-4" />
      <section aria-label="Competency weights" className="mb-20 grid gap-2">
        {visible.map((w) => (
          <div key={w.skill} className="rounded-[28px] bg-white/70 px-5 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="w-56 font-semibold">{w.label}</span>
              <div className="relative h-4 min-w-[140px] flex-1 overflow-hidden rounded-full bg-peach-deep" role="img" aria-label={`weight ${w.weight} of 100`}>
                <div className={cn("h-full rounded-full", w.band === "High" ? "bg-orange" : w.band === "Medium" ? "bg-amber" : "bg-stale")} style={{ width: `${w.weight}%` }} />
              </div>
              <span className="mono w-10 text-right font-medium">{w.weight}</span>
              <Tag tone={w.band === "High" ? "orange" : w.band === "Medium" ? "amber" : "stale"}>{w.band}</Tag>
              <button className="inline-flex min-h-6 items-center text-sm text-ink-soft underline underline-offset-4" onClick={() => setOpen(open === w.skill ? null : w.skill)} aria-expanded={open === w.skill}>
                in {w.support} of {jdCount} JDs · {w.required_count} required
              </button>
              <button className="inline-flex min-h-6 items-center text-sm font-medium text-orange-ink underline underline-offset-4" onClick={() => { setSkillFilter(w.skill); setShown(6); document.getElementById("jds")?.scrollIntoView({ behavior: "smooth" }); }}>view JDs</button>
            </div>
            {open === w.skill && (
              <ul className="mt-3 grid gap-1 border-t border-line pt-3 text-sm">
                {jds.filter((j) => w.jd_ids.includes(j.id)).slice(0, 8).map((j) => (
                  <li key={j.id} className="flex flex-wrap gap-x-3"><a href={j.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">{j.title}</a><span className="text-ink-soft">{j.company} · posted {fmtDate(j.posted_at)} · {j.required.includes(w.skill) ? "required" : j.preferred.includes(w.skill) ? "preferred" : "mentioned"}</span></li>
                ))}
                {w.support > 8 && <li className="text-ink-soft">…and {w.support - 8} more</li>}
              </ul>
            )}
          </div>
        ))}
      </section>

      <section id="jds" aria-label="Job descriptions" className="scroll-mt-8">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-3">
          <h2 className="display text-[clamp(1.7rem,3.2vw,2.5rem)]">The JDs behind the numbers</h2>
          {skillFilter && <button className="tag tone-orange" onClick={() => setSkillFilter("")}>Showing JDs that mention {labels.get(skillFilter)} ✕</button>}
        </div>
        <SourceLine text={`Showing ${Math.min(shown, jdList.length)} of ${jdList.length} JDs. ${source}`} className="-mt-6 mb-10" />
        <StaggerGrid>
          {jdList.slice(0, shown).map((j, i) => {
            const t = TONES[i % TONES.length];
            return (
              <PillCard key={j.id} tone={i % 5 === 0 ? tone : t} className="flex min-h-[300px] flex-col items-center justify-between px-9 py-11 text-center">
                <div>
                  <CardTitle className="text-[clamp(1.4rem,2.2vw,2rem)]">{j.title}</CardTitle>
                  <p className="mt-2 text-sm text-ink-soft">{j.company}</p>
                  {(() => { const r = j.responsibilities.find((x) => !isBlurb(x)); return r ? <p className="mx-auto mt-3 max-w-[19rem] text-sm text-ink-soft">“{r}”</p> : null; })()}
                </div>
                <div className="mt-5 grid gap-3">
                  <TagRow>
                    {j.required.slice(0, 3).map((s) => <Tag key={s} tone={i % 5 === 0 ? tone : t}>{labels.get(s) ?? s}</Tag>)}
                  </TagRow>
                  <p className="text-xs text-ink-soft">
                    {j.location.split(",")[0]} · posted {fmtDate(j.posted_at)} · <a className="underline underline-offset-2" href={j.url} target="_blank" rel="noreferrer">source</a>
                  </p>
                </div>
              </PillCard>
            );
          })}
        </StaggerGrid>
        {shown < jdList.length && (
          <div className="mt-16 flex justify-center">
            <Button size="lg" count={jdList.length - shown} onClick={() => setShown(shown + 6)}>Load more</Button>
          </div>
        )}
      </section>
    </div>
  );
}
