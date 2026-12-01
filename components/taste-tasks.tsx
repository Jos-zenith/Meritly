"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, PillCard, Tag } from "@/components/ui/kit";
import type { TasteTask } from "@/lib/tasks/taste";
import { cn } from "@/lib/ui";

export function TasteTasks({ sql, choice, done }: { sql: { id: string; title: string; intro: string; starter: string; minutes: number }; choice: TasteTask[]; done: Record<string, number> }) {
  return (
    <div className="grid grid-cols-1 gap-10">
      <SqlTaste task={sql} score={done[sql.id]} />
      {choice.map((t) => <ChoiceTaste key={t.id} task={t} score={done[t.id]} />)}
    </div>
  );
}

function Header({ title, minutes, score, tone, role }: { title: string; minutes: number; score?: number; tone: "teal" | "ink" | "purple"; role: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <h3 className="display card-title text-2xl">{title}</h3>
      <Tag tone={tone}>{role}</Tag><Tag tone="ink">~{minutes} min</Tag><Tag tone="amber" title="Indicates initial fit only. Never added to your evidence ladder or passport.">Initial fit only · not evidence</Tag>
      {score !== undefined && <Tag tone={score >= 67 ? "teal" : "orange"} solid>Last score {score}/100</Tag>}
    </div>
  );
}

function SqlTaste({ task, score }: { task: { id: string; title: string; intro: string; starter: string; minutes: number }; score?: number }) {
  const router = useRouter();
  const [sql, setSql] = useState(task.starter);
  const [res, setRes] = useState<{ score: number; hint: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <PillCard tone="teal" size="md" className="px-8 py-9 md:px-12">
      <Header title={task.title} minutes={task.minutes} score={score} tone="teal" role="Data" />
      <p className="mb-4 text-ink-soft">{task.intro}</p>
      <textarea aria-label="SQL" className="mono soft-input min-h-[120px] rounded-[24px] text-sm" value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={async () => {
          setBusy(true);
          const r = await fetch("/api/taste/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ taskId: task.id, sql }) }).then((x) => x.json());
          setBusy(false);
          setRes(r.ok ? r.grading : { score: 0, hint: r.error });
          router.refresh();
        }}>{busy ? "Checking on 2 datasets…" : "Check"}</Button>
        {res && <span className={cn("text-sm", res.score === 100 ? "text-teal-ink" : "text-orange-ink")}>{res.score}/100 · {res.hint}</span>}
      </div>
    </PillCard>
  );
}

function ChoiceTaste({ task, score }: { task: TasteTask; score?: number }) {
  const router = useRouter();
  const [ans, setAns] = useState<Record<string, number>>({});
  const [res, setRes] = useState<{ score: number; feedback: { id: string; correct: boolean; why: string }[] } | null>(null);
  const tone = task.role === "ml_engineer" ? "purple" : "ink";
  const matrix = task.artefact?.kind === "matrix" ? (JSON.parse(task.artefact.content) as { labels: string[]; rows: (string | number)[][] }) : null;
  return (
    <PillCard tone={tone} size="md" className="px-8 py-9 md:px-12">
      <Header title={task.title} minutes={task.minutes} score={score} tone={tone} role={task.role === "ml_engineer" ? "AI/ML" : "Backend"} />
      <p className="mb-4 text-ink-soft">{task.intro}</p>
      {task.artefact?.kind === "json" && <pre className="mono mb-6 overflow-x-auto rounded-[20px] bg-peach p-5 text-xs">{task.artefact.content}</pre>}
      {matrix && (
        <table className="data-table mb-6 max-w-lg rounded-[20px] bg-peach">
          <thead><tr><th /> {matrix.labels.map((l) => <th key={l}>{l}</th>)}</tr></thead>
          <tbody>{matrix.rows.map((r) => <tr key={String(r[0])}><td className="font-medium">{r[0]}</td><td className="mono">{r[1]}</td><td className="mono">{r[2]}</td></tr>)}</tbody>
        </table>
      )}
      <div className="grid grid-cols-1 gap-5">
        {task.questions.map((q) => {
          const fb = res?.feedback.find((f) => f.id === q.id);
          return (
            <fieldset key={q.id} className="min-w-0">
              <legend className="mb-2 font-medium">{q.prompt}</legend>
              <div className="flex flex-wrap gap-2">
                {q.options.map((o, i) => (
                  <button key={i} type="button" aria-pressed={ans[q.id] === i} onClick={() => setAns({ ...ans, [q.id]: i })} className={cn("tag max-w-full whitespace-normal px-4 py-1.5 text-left text-sm", `tone-${tone}`, ans[q.id] === i && "solid")}>{o}</button>
                ))}
              </div>
              {fb && <p className={cn("mt-2 text-sm", fb.correct ? "text-teal-ink" : "text-orange-ink")}>{fb.correct ? "✓ " : "✗ "}{fb.why}</p>}
            </fieldset>
          );
        })}
      </div>
      <div className="mt-6 flex items-center gap-3">
        <Button disabled={Object.keys(ans).length < task.questions.length} onClick={async () => {
          const r = await fetch("/api/taste/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ taskId: task.id, answers: ans }) }).then((x) => x.json());
          if (r.ok) { setRes(r.grading); router.refresh(); }
        }}>Check answers</Button>
        {res && <Tag tone={res.score >= 67 ? "teal" : "orange"} solid>{res.score}/100</Tag>}
      </div>
    </PillCard>
  );
}
