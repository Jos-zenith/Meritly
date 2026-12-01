"use client";
import { useState } from "react";
import { AiLabel, Button, PillCard, Skeleton, Tag } from "@/components/ui/kit";
import { cn } from "@/lib/ui";
import { SourceLine } from "@/components/source-line";
import { JdTraceable } from "@/components/jd-traceable";

interface Req { skill: string; label: string; kind: string; evidence_span: string | null; role_weight: number | null; role_support: number; evidenced: boolean; competencies: { id: string; label: string; level: number; state: string; ai_verified: boolean; claimed: boolean }[] }
interface Result {
  ok: boolean; error?: string; method: "llm" | "rules"; model: string | null; note: string | null; latency_ms: number; dropped_spans: number; unmapped: string[];
  extraction: { experience_min_years: number | null; responsibilities: string[]; assessments_disclosed: string[]; salary_text: string | null; ai_requirements: string[]; education_gates: string[] };
  requirements: Req[]; evidenced_count: number; total: number; role_jd_count: number; role_high_not_in_jd: { skill: string; label: string; weight: number }[];
}

export function PasteJD({ role, source }: { role: string; source: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function go() {
    setBusy(true); setErr(null); setRes(null);
    const r = await fetch("/api/market/paste", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, role }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
    setBusy(false);
    if (!r.ok || r.error) return setErr(r.error ?? "Could not read that JD.");
    setRes(r);
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_1.2fr]">
      <div className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-4">
        <textarea className="soft-input min-h-[260px] rounded-[32px] p-6" placeholder="Paste any job description: LinkedIn, Naukri, a career page…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Job description text" />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={go} disabled={busy || text.trim().length < 80}>{busy ? "Reading…" : "Extract requirements"}</Button>
          <span className="text-sm text-ink-soft">Extraction: Claude Haiku (FAST tier) when configured, otherwise the rule-based extractor. Every skill must quote the JD.</span>
        </div>
        {err && <p className="text-orange-ink" role="alert">{err}</p>}
      </div>

      <div aria-live="polite">
        {busy && <div className="grid gap-3 pt-2">{[80, 60, 70, 50].map((w, i) => <Skeleton key={i} className="h-6" />)}</div>}
        {res && (
          <PillCard tone={res.evidenced_count / Math.max(1, res.total) >= 0.5 ? "teal" : "orange"} size="md" className="px-8 py-9">
            <p className="eyebrow mb-2">Your evidence against this JD</p>
            <p className="display card-title text-3xl">You have evidence for {res.evidenced_count} of {res.total} requirements</p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {res.method === "llm" ? <AiLabel /> : <Tag tone="teal">Rule-based extraction</Tag>}
              {res.model && <Tag tone="ink">{res.model}</Tag>}
              <Tag tone="ink">{(res.latency_ms / 1000).toFixed(1)} s</Tag>
              {res.dropped_spans > 0 && <Tag tone="orange" title="These skills were dropped because their quoted evidence was not found in the JD text.">{res.dropped_spans} unverifiable skill(s) dropped</Tag>}
            </div>
            {res.note && <p className="mt-2 text-xs text-ink-soft">{res.note}</p>}
            <ul className="mt-6 grid gap-2">
              {res.requirements.map((q) => (
                <li key={q.skill} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-line pb-2 text-sm">
                  <span className={cn("mt-0.5 inline-block h-3 w-3 shrink-0 rounded-full", q.evidenced ? "bg-teal" : "bg-orange")} aria-hidden />
                  <span className="font-semibold">{q.label}</span>
                  <Tag tone={q.kind === "required" ? "ink" : "stale"}>{q.kind}</Tag>
                  <span className="text-ink-soft">{q.role_weight !== null ? `role weight ${q.role_weight}, in ${q.role_support} of ${res.role_jd_count} JDs` : "not in this role's graph"}</span>
                  <span className="w-full pl-6 text-ink-soft">
                    {q.evidenced ? "Evidence: " + q.competencies.filter((c) => c.level >= 2).map((c) => `${c.label} L${c.level}`).join(", ")
                      : q.competencies.some((c) => c.state === "weakness") ? "Attempted, not yet passed"
                      : q.competencies.some((c) => c.claimed) ? "Claimed only (L0)" : "No evidence yet"}
                    {q.evidence_span && <> · JD says: <q className="italic">{q.evidence_span}</q></>}
                  </span>
                </li>
              ))}
            </ul>
            {res.extraction.assessments_disclosed.length > 0 && <p className="mt-4 text-sm"><b>Assessments disclosed:</b> {res.extraction.assessments_disclosed.join(", ")}</p>}
            {res.extraction.experience_min_years !== null && <p className="mt-1 text-sm"><b>Experience:</b> {res.extraction.experience_min_years}+ years stated</p>}
            {res.extraction.salary_text && <p className="mt-1 text-sm"><b>Salary text:</b> {res.extraction.salary_text}</p>}
            <SourceLine className="mt-4" text={`"Role weight" and "in N of ${res.role_jd_count} JDs" refer to the role graph. ${source}`} />
            {res.role_high_not_in_jd.length > 0 && <p className="mt-4 text-sm text-ink-soft">High-weight in the role graph but not asked here: {res.role_high_not_in_jd.map((x) => x.label).join(", ")}.</p>}
            {res.unmapped.length > 0 && <p className="mt-1 text-xs text-ink-soft">Unmapped (kept for human review, never auto-added): {res.unmapped.slice(0, 6).join(", ")}</p>}
            <JdTraceable text={text} />
          </PillCard>
        )}
        {!res && !busy && (
          <div className="grid h-full place-items-center rounded-[48px] border-[1.5px] border-dashed border-line p-10 text-center text-ink-soft">
            Paste a JD to see its competencies, how it compares with the role graph, and which requirements you already have evidence for.
          </div>
        )}
      </div>
    </div>
  );
}
