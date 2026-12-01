"use client";
import { useState } from "react";
import { AiLabel, Button, Tag } from "@/components/ui/kit";
import type { JdInterpretation } from "@/lib/ai/jd";

const MAP: Record<string, { text: string; tone: "teal" | "amber" | "orange" | "stale" }> = {
  confirmed: { text: "mapped (matcher)", tone: "teal" },
  suggested: { text: "AI suggestion · needs review", tone: "amber" },
  conflict: { text: "conflict · needs review", tone: "orange" },
  unresolved: { text: "unresolved", tone: "stale" },
};

/** Traceable JD reading: every row quotes the JD; uncertain mappings are shown as such, never forced. */
export function JdTraceable({ text }: { text: string }) {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<JdInterpretation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true); setErr(null);
    const res = await fetch("/api/ai/jd", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
    setBusy(false);
    if (!res.ok) return setErr(res.error ?? "Could not read that JD.");
    setR(res.interpretation);
  }
  if (!r) return (
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <Button variant="outline" onClick={go} disabled={busy}>{busy ? "Reading…" : "Show the full traceable reading"}</Button>
      <span className="text-xs text-ink-soft">Eligibility, fresher fit, contradictions, and every requirement with the JD text it came from.</span>
      {err && <p className="w-full text-sm text-orange-ink" role="alert">{err}</p>}
    </div>
  );
  return (
    <div className="mt-6 grid gap-3 rounded-[28px] bg-white p-6 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {r.method === "rules+ai" ? <AiLabel /> : <Tag tone="teal">Rule-based only</Tag>}
        <Tag tone="ink">{r.provenance.prompt_version ?? "rules"}</Tag>
        {r.provenance.model && <Tag tone="ink">{r.provenance.model}</Tag>}
        <Tag tone={r.fresher_suitability.verdict === "suitable" ? "teal" : r.fresher_suitability.verdict === "unsuitable" ? "orange" : "stale"}>Fresher fit: {r.fresher_suitability.verdict}</Tag>
        {r.status === "needs_review" && <Tag tone="orange">Needs review</Tag>}
      </div>
      {r.note && <p className="text-xs text-ink-soft">{r.note}</p>}
      <p className="text-ink-soft">{r.fresher_suitability.reasons.join(" ")}</p>
      {r.experience.min_years !== null && <p><b>Experience:</b> {r.experience.min_years}{r.experience.max_years !== null ? `–${r.experience.max_years}` : "+"} years{r.experience.evidence && <> · <q className="italic">{r.experience.evidence}</q></>} <span className="text-ink-soft">(years are context, not evidence of skill)</span></p>}
      {r.eligibility_restrictions.length > 0 && <p><b>Eligibility gates:</b> {r.eligibility_restrictions.map((e) => `${e.kind.replace("_", " ")}: “${e.span}”`).join(" · ")}</p>}
      {r.ambiguities.length > 0 && <div><b>Contradictions / ambiguities:</b><ul className="list-disc pl-5">{r.ambiguities.map((a, i) => <li key={i}>{a.issue} <span className="text-ink-soft">({a.source === "rules" ? "rule" : "AI"})</span></li>)}</ul></div>}
      <table className="mt-2 w-full text-left text-xs">
        <thead><tr className="text-ink-soft"><th className="py-1">Requirement</th><th>Class</th><th>Competency</th><th>Mapping</th><th>JD says</th></tr></thead>
        <tbody>
          {r.requirements.map((q, i) => (
            <tr key={i} className="border-t border-line align-top">
              <td className="py-1 pr-2 font-semibold">{q.phrase}</td>
              <td className="pr-2">{q.requirement}</td>
              <td className="mono pr-2">{q.competency_id ?? "—"}</td>
              <td className="pr-2"><Tag tone={MAP[q.mapping_status].tone} className="text-[10px]">{MAP[q.mapping_status].text}</Tag></td>
              <td className="text-ink-soft"><q className="italic">{q.span}</q>{q.notes.length > 0 && <span className="block">{q.notes.join(" ")}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(r.dropped.unverifiable_spans > 0 || r.dropped.invalid_ids > 0) && <p className="text-xs text-ink-soft">Dropped: {r.dropped.unverifiable_spans} item(s) whose quoted text was not in the JD, {r.dropped.invalid_ids} non-canonical competency id(s).</p>}
    </div>
  );
}
