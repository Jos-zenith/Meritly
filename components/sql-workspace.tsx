"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button, DetLabel, Tag } from "@/components/ui/kit";
import { SqlEditor } from "@/components/sql-editor";
import { ResultTable } from "@/components/result-table";
import { browserRunner, warmBrowserRunner } from "@/lib/grader/runner-browser";
import { runVisibleAgainst, type VisibleRun, type VisibleTables } from "@/lib/grader/visible";
import type { Table } from "@/lib/tasks/quickkart/columns";
import { SQL_TASKS } from "@/lib/tasks/catalog";
import type { Cell } from "@/lib/grader/types";
import { cn } from "@/lib/ui";

export interface SchemaTable { name: string; columns: [string, string][]; sample: Cell[][]; rowCount: number }

export function SqlWorkspace({ taskId, seed, attemptId, schema, readOnly, initialSql, visibleExpected, visibleTables }: { taskId: string; seed: number; attemptId: string; schema: SchemaTable[]; readOnly: boolean; projectId?: string; initialSql?: string; visibleExpected: Table; visibleTables: VisibleTables }) {
  const task = SQL_TASKS[taskId];
  const router = useRouter();
  const draftKey = `pp-draft-${taskId}`;
  const [sql, setSql] = useState(initialSql ?? task.starter);
  const [run, setRun] = useState<VisibleRun | null>(null);
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState(schema[0]?.name ?? "orders");
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    warmBrowserRunner();
    const d = typeof window !== "undefined" ? localStorage.getItem(draftKey) : null;
    if (d && !initialSql) setSql(d);
    const t0 = Date.now();
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [draftKey, initialSql]);
  useEffect(() => { localStorage.setItem(draftKey, sql); }, [sql, draftKey]);

  const doRun = async () => {
    setRunning(true); setErr(null);
    try { setRun(await runVisibleAgainst(visibleExpected, visibleTables, sql, browserRunner)); } catch (e) { setErr((e as Error).message); }
    setRunning(false);
  };
  const submit = async () => {
    setSubmitting(true); setErr(null);
    const r = await fetch("/api/sql/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attemptId, sql }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error" }));
    if (!r.ok) { setSubmitting(false); return setErr(r.error); }
    localStorage.removeItem(draftKey);
    router.push(`/results/${r.submissionId}`);
  };
  const table = useMemo(() => schema.find((t) => t.name === tab)!, [schema, tab]);
  const mm = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
      <aside className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-6">
        <div>
          <p className="eyebrow mb-3 text-ink">Rules</p>
          <ul className="grid gap-2 text-sm">
            {task.rules.map((r) => <li key={r} className="flex gap-2"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-orange" aria-hidden />{r}</li>)}
          </ul>
        </div>
        <div>
          <p className="eyebrow mb-3 text-ink">Schema · sample rows (visible dataset)</p>
          <div className="mb-3 flex flex-wrap gap-1" role="tablist">
            {schema.map((t) => (
              <button key={t.name} role="tab" aria-selected={tab === t.name} onClick={() => setTab(t.name)} className={cn("tag tone-ink mono", tab === t.name && "solid")}>{t.name}</button>
            ))}
          </div>
          <p className="mb-2 text-xs text-ink-soft"><span className="mono break-words">{table.columns.map(([c, ty]) => `${c} ${ty}`).join(", ")}</span> · {table.rowCount} rows</p>
          <ResultTable columns={table.columns.map(([c]) => c)} rows={table.sample} max={6} />
        </div>
      </aside>

      <section className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-4">
        <SqlEditor label={`${task.title} · SQLite`} value={sql} onChange={setSql} onRun={doRun} height={380} />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={doRun} disabled={running}>{running ? "Running…" : "Run (visible data)"}</Button>
          <Button onClick={submit} disabled={submitting || readOnly}>{submitting ? "Grading on hidden datasets…" : "Submit for grading"}</Button>
          <Tag tone="ink" title="Time on this attempt">⏱ {mm} · target {task.est_minutes} min</Tag>
          <span className="text-xs text-ink-soft">Ctrl/⌘ + Enter runs</span>
        </div>
        {readOnly && <p className="text-sm text-orange-ink">Read-only demo: exit the demo to submit your own attempt.</p>}
        {err && <p className="text-orange-ink" role="alert">{err}</p>}
        {run && (
          <div className="grid gap-3" aria-live="polite">
            {run.guard_error && <p className="text-orange-ink">{run.guard_error}</p>}
            {run.check && (
              <div className={cn("pill-card sm px-6 py-4", run.check.pass ? "tone-teal" : "tone-orange")}>
                <p className="card-title font-semibold">{run.check.pass ? "Matches the expected answer on the visible dataset" : "Doesn't match the visible dataset yet"} <DetLabel className="ml-2" /></p>
                {run.check.hint && <p className="mt-1 text-sm text-ink-soft">{run.check.hint}</p>}
                <p className="mt-1 text-xs text-ink-soft">This check never counts. Submit runs the hidden tests on 3 datasets you haven&apos;t seen.</p>
              </div>
            )}
            {run.result?.ok && <ResultTable columns={run.result.columns} rows={run.result.rows} caption={`Your result (${run.result.rows.length} rows, ${run.result.ms} ms)`} />}
            {run.check && !run.check.pass && <ResultTable columns={run.check.expected_sample.columns} rows={run.check.expected_sample.rows} caption="Expected on the visible dataset (first rows)" max={6} />}
            {run.result && !run.result.ok && <p className="mono text-sm text-orange-ink">{run.result.error}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
