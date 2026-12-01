"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Tag } from "@/components/ui/kit";
import { SqlEditor } from "@/components/sql-editor";
import { ResultTable } from "@/components/result-table";
import { browserRunner, warmBrowserRunner } from "@/lib/grader/runner-browser";
import { runVisibleAgainst, type VisibleRun, type VisibleTables } from "@/lib/grader/visible";
import type { Table } from "@/lib/tasks/quickkart/columns";
import type { SchemaTable } from "@/components/sql-workspace";
import { cn } from "@/lib/ui";

export function AuditWorkspace({ aiQuery, hints, seed, schema, readOnly, visibleExpected, visibleTables }: { aiQuery: string; hints: { id: string; hint: string }[]; seed: number; schema: SchemaTable[]; readOnly: boolean; visibleExpected: Table; visibleTables: VisibleTables }) {
  const router = useRouter();
  const [marks, setMarks] = useState<number[]>([]);
  const [expl, setExpl] = useState<Record<number, string>>({});
  const [fix, setFix] = useState(aiQuery);
  const [hintsUsed, setHintsUsed] = useState<string[]>([]);
  const [run, setRun] = useState<VisibleRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const lines = aiQuery.split("\n");
  useEffect(() => warmBrowserRunner(), []);

  const nextHint = hints.find((h) => !hintsUsed.includes(h.id));

  return (
    <div className="grid gap-10">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-4">
          <SqlEditor label="AI-generated query (read-only)" value={aiQuery} readOnly markable marks={marks} onMarksChange={setMarks} height={520} />
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Tag tone="orange">{marks.length} line{marks.length === 1 ? "" : "s"} marked</Tag>
            {nextHint ? (
              <button className="underline underline-offset-4" onClick={() => setHintsUsed([...hintsUsed, nextHint.id])}>Reveal a hint (costs 1 credit; that bug no longer counts as found unaided)</button>
            ) : <span className="text-ink-soft">All hints revealed.</span>}
          </div>
          {hintsUsed.length > 0 && (
            <ul className="grid gap-2 text-sm">
              {hintsUsed.map((id, i) => <li key={id} className="rounded-[18px] bg-white px-4 py-2"><b>Hint {i + 1}:</b> {hints.find((h) => h.id === id)?.hint}</li>)}
            </ul>
          )}
        </section>

        <section className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-4">
          <p className="eyebrow text-ink">Why is each marked line wrong? (one line each)</p>
          {!marks.length && <p className="rounded-[24px] border-[1.5px] border-dashed border-line p-6 text-sm text-ink-soft">Click a line number in the AI query to mark it.</p>}
          {marks.map((n) => (
            <label key={n} className="grid gap-1">
              <span className="mono text-xs text-ink-soft">line {n}: {lines[n - 1]?.trim().slice(0, 70)}</span>
              <input className="soft-input" value={expl[n] ?? ""} onChange={(e) => setExpl({ ...expl, [n]: e.target.value })} placeholder="What goes wrong in the numbers?" maxLength={300} />
            </label>
          ))}
        </section>
      </div>

      <section className="grid gap-4">
        <SqlEditor label="Your corrected query" value={fix} onChange={setFix} height={420} onRun={async () => setRun(await runVisibleAgainst(visibleExpected, visibleTables, fix, browserRunner))} />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={async () => setRun(await runVisibleAgainst(visibleExpected, visibleTables, fix, browserRunner))}>Run (visible data)</Button>
          <Button disabled={busy || readOnly} onClick={async () => {
            setBusy(true); setErr(null);
            const r = await fetch("/api/audit/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql: fix, marks, explanations: Object.fromEntries(Object.entries(expl).map(([k, v]) => [k, v])), hints_used: hintsUsed }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
            if (!r.ok) { setBusy(false); return setErr(r.error); }
            router.push(`/results/${r.submissionId}`);
          }}>{busy ? "Running witness datasets…" : "Submit audit"}</Button>
          {readOnly && <span className="text-sm text-ink-soft">Read-only demo.</span>}
        </div>
        {err && <p className="text-orange-ink" role="alert">{err}</p>}
        {run?.check && (
          <div className={cn("pill-card sm px-6 py-4", run.check.pass ? "tone-teal" : "tone-orange")}>
            <p className="card-title font-semibold">{run.check.pass ? "Matches the expected answer on the visible dataset" : "Doesn't match the visible dataset"}</p>
            {run.check.hint && <p className="mt-1 text-sm text-ink-soft">{run.check.hint}</p>}
            <p className="mt-1 text-xs text-ink-soft">The visible dataset has no multi-refund orders, so it cannot catch every bug. The witness datasets can.</p>
          </div>
        )}
        {run?.result?.ok && <ResultTable columns={run.result.columns} rows={run.result.rows} caption="Corrected query on the visible dataset" />}
        {run?.result && !run.result.ok && <p className="mono text-sm text-orange-ink">{run.result.error}</p>}
        <details className="text-sm"><summary className="cursor-pointer text-ink-soft underline underline-offset-4">Schema</summary><p className="mono mt-2 text-xs">{schema.map((t) => `${t.name}(${t.columns.map(([c]) => c).join(", ")})`).join("  ·  ")}</p></details>
      </section>
    </div>
  );
}
