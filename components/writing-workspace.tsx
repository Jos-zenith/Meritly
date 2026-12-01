"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Tag } from "@/components/ui/kit";
import { ResultTable } from "@/components/result-table";
import type { Cell } from "@/lib/grader/types";
import { cn } from "@/lib/ui";

export function WritingWorkspace({ t2SubmissionId, t2Date, t2Passed, t2Output, categories, maxWords, readOnly }: {
  t2SubmissionId: string; t2Date: string; t2Passed: string; t2Output: { columns: string[]; rows: Cell[][] } | null;
  categories: { category: string; sep: number; oct: number; delta: number }[]; maxWords: number; readOnly: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const words = (text.trim().match(/\S+/g) ?? []).length;
  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.2fr]">
      <aside className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-6">
        <div>
          <p className="eyebrow mb-2 text-ink">Your T2 output ({t2Date}, {t2Passed} hidden tests)</p>
          {t2Output ? <ResultTable columns={t2Output.columns} rows={t2Output.rows} /> : <p className="text-sm text-ink-soft">No output captured.</p>}
        </div>
        <div>
          <p className="eyebrow mb-2 text-ink">Net revenue by category, Sep → Oct (your visible dataset)</p>
          <ResultTable columns={["category", "september", "october", "change"]} rows={categories.map((c) => [c.category, c.sep, c.oct, c.delta])} />
        </div>
      </aside>
      <section className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-4">
        <label htmlFor="t3" className="eyebrow text-ink">Your note to the ops head</label>
        <textarea id="t3" className="soft-input min-h-[300px] rounded-[32px] p-6 text-base leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} placeholder="Lead with the answer. Use your numbers. One caveat. One next step." />
        <div className="flex flex-wrap items-center gap-3">
          <Tag tone={words > maxWords ? "orange" : "teal"}>{words} / {maxWords} words</Tag>
          <Button disabled={busy || readOnly || words < 20} onClick={async () => {
            setBusy(true); setErr(null);
            const r = await fetch("/api/t3/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, t2SubmissionId }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
            if (!r.ok) { setBusy(false); return setErr(r.error); }
            router.push(`/results/${r.submissionId}`);
          }}>{busy ? "Two independent AI judgements…" : "Submit for scoring"}</Button>
        </div>
        <p className={cn("text-xs text-ink-soft")}>Scored on 5 criteria (0–2 each) by an LLM judge that must quote your words verbatim. It runs twice; if the runs disagree, the result is marked “needs human review” and no evidence is upgraded. Grammar never lowers your substance scores.</p>
        {err && <p className="text-orange-ink" role="alert">{err}</p>}
      </section>
    </div>
  );
}
