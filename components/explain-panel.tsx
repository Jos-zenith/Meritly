"use client";
import { useState } from "react";
import { AiLabel, Button, PillCard, Tag } from "@/components/ui/kit";
import type { AiEvaluation } from "@/lib/db/types";
import type { ExplanationEvalOut } from "@/lib/ai/explain";

const STATUS: Record<AiEvaluation["status"], string> = {
  ok: "Reviewed",
  uncertain: "The reviewer was unsure: treat this as a hint, not a verdict",
  needs_review: "Held for human review (your text addressed the reviewer)",
  unavailable: "AI review is unavailable right now; your explanation is saved",
  invalid: "The AI output could not be verified, so it is not shown",
};

/** Student explains their own graded work; an AI reviews the reasoning. Never changes the score. */
export function ExplainPanel({ submissionId, initial, readOnly }: { submissionId: string; initial: AiEvaluation[]; readOnly: boolean }) {
  const [items, setItems] = useState(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function send() {
    setBusy(true); setErr(null);
    const r = await fetch("/api/ai/explain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ submissionId, explanation: text }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setItems((x) => [r.evaluation, ...x]);
    setText("");
  }
  return (
    <div className="grid gap-4">
      <p className="max-w-3xl text-sm text-ink-soft">Explain in your own words how your solution works and why any failing check fails. An AI reviews your <b>reasoning</b> against the hidden-test results above. It never changes your score, your evidence or your level.</p>
      {!readOnly && (
        <div className="grid gap-3">
          <textarea className="soft-input min-h-[120px] rounded-[24px] p-4 text-sm" maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. I joined refunds after aggregating items so each order counts once; the fan-out check fails because…" aria-label="Your explanation" />
          <div className="flex items-center gap-3"><Button variant="outline" onClick={send} disabled={busy || text.trim().length < 40}>{busy ? "Reviewing…" : "Review my reasoning"}</Button><span className="text-xs text-ink-soft">{text.length}/1500</span></div>
          {err && <p className="text-sm text-orange-ink" role="alert">{err}</p>}
        </div>
      )}
      {items.map((e) => {
        const o = e.output as ExplanationEvalOut | null;
        return (
          <PillCard key={e.id} tone={e.status === "ok" ? "purple" : "stale"} size="sm" className="px-6 py-5 text-sm">
            <div className="mb-2 flex flex-wrap items-center gap-2"><AiLabel /><Tag tone="ink">{e.prompt_version}</Tag><Tag tone="ink">{e.model}</Tag><span className="text-xs text-ink-soft">{STATUS[e.status]}</span></div>
            <p className="mb-2 whitespace-pre-wrap text-ink-soft">“{e.student_input}”</p>
            {o && (e.status === "ok" || e.status === "uncertain") && (
              <div className="grid gap-2">
                <p>{o.feedback}</p>
                <div className="flex flex-wrap gap-2"><Tag tone="ink">Reasoning {o.reasoning}/2</Tag><Tag tone={o.consistent_with_results ? "teal" : "orange"}>{o.consistent_with_results ? "Consistent with the test results" : "Not consistent with the test results"}</Tag></div>
                {o.misconceptions.length > 0 && <p><b>Misconceptions:</b> {o.misconceptions.join(" · ")}</p>}
                {o.claims.length > 0 && <ul className="grid gap-1">{o.claims.map((c, i) => <li key={i}><Tag tone={c.verdict === "correct" ? "teal" : c.verdict === "incorrect" ? "orange" : "stale"} className="text-[10px]">{c.verdict}</Tag> <q className="italic">{c.quote}</q> <span className="text-ink-soft">{c.note}</span></li>)}</ul>}
              </div>
            )}
          </PillCard>
        );
      })}
    </div>
  );
}
