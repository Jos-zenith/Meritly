"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, PillCard, Tag } from "@/components/ui/kit";
import type { Profile } from "@/lib/db/types";
import { cn } from "@/lib/ui";

const ROLES = [
  { id: "data_analyst", label: "Data Analyst", note: "Full graded pathway", tone: "teal" },
  { id: "backend_dev", label: "Backend Developer", note: "Market map + roadmap", tone: "ink" },
  { id: "ml_engineer", label: "AI/ML Engineer", note: "Market map + roadmap", tone: "purple" },
  { id: "frontend_fullstack", label: "Frontend / Full Stack", note: "Market map + roadmap", tone: "amber" },
  { id: "not_sure", label: "Not sure yet", note: "3 four-minute taste tasks", tone: "orange" },
] as const;

const SAMPLES = [
  'B.Tech CS 2nd year, interests AI and problem solving, skills Python and basic maths, goal "Not sure"',
  "Full Stack Developer with HTML, CSS and JS",
  "AI/ML Engineer with Python and maths, 10 hours a week, 12 weeks",
];

export function OnboardingForm({ skills, interests, initial, notSure }: { skills: { id: string; label: string }[]; interests: string[]; initial: Profile | null; notSure: boolean }) {
  const router = useRouter();
  const [quick, setQuick] = useState("");
  const [education, setEducation] = useState(initial?.education ?? "");
  const [year, setYear] = useState<number | "">(initial?.year ?? "");
  const [ints, setInts] = useState<string[]>(initial?.interests ?? []);
  const [claimed, setClaimed] = useState<string[]>(initial?.claimed_skills ?? []);
  const [hours, setHours] = useState(initial?.hours_per_week ?? 8);
  const [weeks, setWeeks] = useState<number | "">(initial?.target_weeks ?? "");
  const [role, setRole] = useState<string>(notSure ? "not_sure" : initial ? initial.target_role ?? "not_sure" : "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [parsedNote, setParsedNote] = useState<string | null>(null);

  const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

  async function parse(text: string) {
    setQuick(text);
    const r = await fetch("/api/profile/parse", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }).then((x) => x.json());
    if (!r.ok) return setParsedNote(r.error);
    const p = r.parsed;
    if (p.education) setEducation(p.education);
    if (p.year) setYear(p.year);
    if (p.interests.length) setInts(p.interests);
    if (p.claimed_skills.length) setClaimed(p.claimed_skills);
    if (p.hours_per_week) setHours(p.hours_per_week);
    if (p.target_weeks) setWeeks(p.target_weeks);
    if (p.target_role) setRole(p.target_role);
    const found = [p.education && "education", p.year && "year", p.interests.length && "interests", p.claimed_skills.length && "skills", p.target_role && "goal", p.hours_per_week && "hours", p.target_weeks && "timeline"].filter(Boolean);
    setParsedNote(found.length ? `Filled ${found.join(", ")} from your sentence (rule-based parser, no AI). Check below.` : "Couldn't read that sentence; fill the fields below.");
  }

  async function save(roleOverride?: string) {
    const r0 = roleOverride ?? role;
    if (!r0) return setMsg("Pick a target role, or 'Not sure yet'.");
    setRole(r0);
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ education: education || null, year: year === "" ? null : Number(year), interests: ints, claimed_skills: claimed, hours_per_week: Number(hours) || 8, target_weeks: weeks === "" ? null : Number(weeks), target_role: r0 === "not_sure" ? null : r0 }),
    }).then((x) => x.json());
    if (!r.ok) { setBusy(false); return setMsg(r.error); }
    // Home shows where the student stands and the first step; unsure students start with taste tasks.
    router.push(r0 === "not_sure" ? "/discover" : "/dashboard");
    router.refresh();
  }

  const editing = !!initial;
  const roleLabel = ROLES.find((r) => r.id === role)?.label;

  return (
    <div className="grid grid-cols-1 gap-12 *:min-w-0">
      <fieldset className="min-w-0">
        <legend className="eyebrow mb-2 text-ink">{editing ? "Target role" : "1 click to start: pick a role"}</legend>
        {!editing && <p className="mb-5 text-sm text-ink-soft">That&apos;s all we need. Hours default to 8 a week; everything else is optional and can be added later.</p>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {ROLES.map((r) => (
            <button key={r.id} type="button" disabled={busy} onClick={() => (editing ? setRole(r.id) : save(r.id))} aria-pressed={role === r.id}
              className={cn("pill-card sm px-5 py-6 text-center", `tone-${r.tone}`, role === r.id ? "ring-4 ring-offset-2 ring-offset-peach" : "opacity-90")}
              style={role === r.id ? { ["--tw-ring-color" as string]: "var(--c)" } : undefined}>
              <span className="card-title display block text-lg">{r.label}</span>
              <span className="mt-1 block text-xs text-ink-soft">{busy && role === r.id ? "Starting…" : r.note}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <PillCard tone="orange" size="md" className="px-8 py-8 md:px-12">
        <label htmlFor="quick" className="eyebrow mb-3 block text-ink">Or describe yourself in one line</label>
        <div className="flex flex-col gap-3 md:flex-row">
          <input id="quick" className="pill-input" placeholder='e.g. "BCA final year, SQL and Excel, 8 hours a week, Data Analyst"' value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => e.key === "Enter" && quick && parse(quick)} />
          <Button onClick={() => quick && parse(quick)} disabled={!quick}>Fill</Button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          <span className="text-ink-soft">Try:</span>
          {SAMPLES.map((s) => <button key={s} className="tag tone-orange hover:bg-peach" onClick={() => parse(s)}>{s.length > 46 ? s.slice(0, 44) + "…" : s}</button>)}
        </div>
        {parsedNote && <p className="mt-3 text-sm text-ink-soft" role="status">{parsedNote}</p>}
        {!editing && parsedNote && role && (
          <Button className="mt-4" onClick={() => save()} disabled={busy}>{busy ? "Saving…" : `Continue${roleLabel ? ` as ${roleLabel}` : ""}`}</Button>
        )}
      </PillCard>

      <details open={editing} className="rounded-[40px] bg-white/60 px-7 py-6">
        <summary className="cursor-pointer font-semibold">{editing ? "Details" : "Add details (optional, about 30 seconds)"}</summary>
        <div className="mt-8 grid gap-10">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            <label className="grid gap-2"><span className="eyebrow text-ink">Education</span><input className="soft-input" value={education} onChange={(e) => setEducation(e.target.value)} placeholder="BCA, B.Tech CS…" /></label>
            <label className="grid gap-2"><span className="eyebrow text-ink">Year</span>
              <select className="soft-input" value={year} onChange={(e) => setYear(e.target.value === "" ? "" : Number(e.target.value))}>
                <option value="">—</option>{[1, 2, 3, 4, 5].map((y) => <option key={y} value={y}>Year {y}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-2"><span className="eyebrow text-ink">Hours / week</span><input type="number" min={2} max={40} className="soft-input" value={hours} onChange={(e) => setHours(Number(e.target.value))} /></label>
              <label className="grid gap-2"><span className="eyebrow text-ink">Weeks</span><input type="number" min={2} max={26} className="soft-input" value={weeks} onChange={(e) => setWeeks(e.target.value === "" ? "" : Number(e.target.value))} placeholder="any" /></label>
            </div>
          </div>
          <fieldset className="min-w-0">
            <legend className="eyebrow mb-3 text-ink">Interests (used to rank roles if you&apos;re not sure)</legend>
            <div className="flex flex-wrap gap-2">
              {interests.map((i) => <button type="button" key={i} aria-pressed={ints.includes(i)} onClick={() => setInts(toggle(ints, i))} className={cn("tag tone-purple px-4 py-1 text-sm", ints.includes(i) && "solid")}>{i}</button>)}
            </div>
          </fieldset>
          <fieldset className="min-w-0">
            <legend className="eyebrow mb-1 text-ink">Skills you claim</legend>
            <p className="mb-3 text-sm text-ink-soft">Shown as L0 · Claimed. Graded tasks are what move you up the ladder.</p>
            <div className="flex flex-wrap gap-2">
              {skills.map((s) => <button type="button" key={s.id} aria-pressed={claimed.includes(s.id)} onClick={() => setClaimed(toggle(claimed, s.id))} className={cn("tag tone-ink px-3 text-sm", claimed.includes(s.id) && "solid")}>{s.label}</button>)}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-4">
            <Button size="lg" onClick={() => save()} disabled={busy || !role}>{busy ? "Saving…" : editing ? "Save profile" : role ? `Continue${roleLabel ? ` as ${roleLabel}` : ""}` : "Pick a role above first"}</Button>
            {claimed.length > 0 && <Tag tone="amber">{claimed.length} claimed · L0</Tag>}
          </div>
        </div>
      </details>
      {msg && <p className="text-orange-ink" role="alert">{msg}</p>}
    </div>
  );
}
