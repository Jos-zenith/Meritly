"use client";
import { useState } from "react";
import { Button, Tag } from "@/components/ui/kit";

type R = { ok: boolean; reason?: string; message?: string; model: string; latency_ms?: number; input_tokens?: number; output_tokens?: number; fallback?: boolean; required?: { name: string; evidence_span: string }[]; preferred?: { name: string; evidence_span: string }[]; assessments?: string[]; salary_text?: string | null; dropped_by_guard?: number };

export function AiCheck({ sample }: { sample: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<R | null>(null);
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <pre className="mono max-h-[320px] overflow-auto whitespace-pre-wrap rounded-[24px] bg-white p-5 text-xs">{sample}</pre>
      <div className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-3" aria-live="polite">
        <div><Button onClick={async () => { setBusy(true); const r = await fetch("/api/ai/check", { method: "POST" }).then((x) => x.json()).catch(() => ({ result: { ok: false, message: "Network error", model: "" } })); setRes(r.result ?? { ok: false, message: r.error, model: "" }); setBusy(false); }} disabled={busy}>{busy ? "Calling the model…" : "Run a live AI check"}</Button></div>
        <p className="text-xs text-ink-soft">One uncached call to the FAST-tier model: extracts this JD, then the server keeps only skills whose quoted evidence is in the text.</p>
        {res && !res.ok && <p className="text-sm text-orange-ink">AI is off: {res.message}</p>}
        {res?.ok && (
          <div className="grid gap-2 rounded-[24px] bg-white p-5 text-sm">
            <div className="flex flex-wrap gap-2"><Tag tone="purple">{res.model}{res.fallback ? " (fallback)" : ""}</Tag><Tag tone="ink">{((res.latency_ms ?? 0) / 1000).toFixed(1)} s</Tag><Tag tone="ink">{res.input_tokens} in / {res.output_tokens} out tokens</Tag><Tag tone={res.dropped_by_guard ? "orange" : "teal"}>{res.dropped_by_guard ?? 0} dropped by quote guard</Tag></div>
            <p><b>Required:</b> {res.required?.map((s) => `${s.name} (“${s.evidence_span}”)`).join("; ")}</p>
            <p><b>Preferred:</b> {res.preferred?.map((s) => `${s.name} (“${s.evidence_span}”)`).join("; ") || "—"}</p>
            <p><b>Assessments disclosed:</b> {res.assessments?.join(", ") || "—"} · <b>Salary text:</b> {res.salary_text ?? "—"}</p>
          </div>
        )}
      </div>
    </div>
  );
}
