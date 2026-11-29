"use client";
import Link from "next/link";
import { useState } from "react";
import { Bar, BarChart, Cell as RCell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FilterBar, Tag } from "@/components/ui/kit";
import { cn, STATE_LABEL } from "@/lib/ui";
import type { GapState } from "@/lib/engine/types";

export interface GapRow {
  id: string; label: string; skill: string; weight: number; band: string; support: number; assessable: boolean;
  state: GapState; level: number; stale: boolean; ai_verified: boolean; claimed: boolean; severity: number; priority: number;
  last: string | null; evidence_href: string | null; evidence_reason: string | null; task_href: string | null; needs_review: boolean;
}

/** Heatmap columns (AI-verified is a separate column, never a rung). */
const COLS: { key: string; label: string; match: (r: GapRow) => boolean; tone: string }[] = [
  { key: "unassessed", label: "Unassessed", match: (r) => r.state === "unassessed", tone: "bg-amber/70" },
  { key: "weakness", label: "Weakness", match: (r) => r.state === "weakness", tone: "bg-orange" },
  { key: "l1", label: "L1 Recalled", match: (r) => r.state === "recalled", tone: "bg-amber" },
  { key: "l2", label: "L2 Applied", match: (r) => r.level === 2 && !r.stale, tone: "bg-teal" },
  { key: "l3", label: "L3 Defended", match: (r) => r.level === 3 && !r.stale, tone: "bg-purple" },
  { key: "stale", label: "Stale", match: (r) => r.state === "stale", tone: "bg-stale" },
];

const COLOR: Record<string, string> = { weakness: "#ec5323", unassessed: "#f4a41c", recalled: "#f4a41c", strength: "#078f7c", stale: "#9c8f8a" };

export function GapExplorer({ rows }: { rows: GapRow[] }) {
  const [state, setState] = useState("all");
  const [band, setBand] = useState("all");
  const shown = rows.filter((r) => (state === "all" || r.state === state) && (band === "all" || r.band === band));

  return (
    <div>
      <FilterBar>
        <select aria-label="Evidence state" className="pill-input pill-select" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="all">State: all</option>
          {(["weakness", "unassessed", "recalled", "strength", "stale"] as GapState[]).map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
        </select>
        <select aria-label="Importance" className="pill-input pill-select" value={band} onChange={(e) => setBand(e.target.value)}>
          <option value="all">Importance: all</option><option value="High">High</option><option value="Medium">Medium</option><option value="Low">Low</option>
        </select>
      </FilterBar>

      <section aria-label="Evidence heatmap" className="overflow-x-auto rounded-[36px] bg-white p-4 md:p-6">
        <table className="w-full min-w-[760px] border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              <th className="eyebrow pb-2 text-left">Competency · weight</th>
              {COLS.map((c) => <th key={c.key} className="eyebrow pb-2 text-center">{c.label}</th>)}
              <th className="eyebrow border-l-[1.5px] border-line pb-2 pl-2 text-center text-purple-ink">AI-verified ✓</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="py-1 pr-3">
                  <span className="font-semibold">{r.label}</span>
                  <span className="ml-2 text-xs text-ink-soft">{r.weight} · {r.band}{!r.assessable && " · not gradable yet"}{r.claimed && " · claimed L0"}</span>
                  {r.needs_review && <Tag tone="orange" className="ml-2 text-xs">needs review</Tag>}
                </td>
                {COLS.map((c) => {
                  const on = c.match(r);
                  const href = on ? r.evidence_href ?? r.task_href : null;
                  const cell = <span className={cn("block h-9 rounded-full", on ? c.tone : "bg-peach/70")} aria-label={on ? `${r.label}: ${c.label}` : undefined} />;
                  return <td key={c.key} className="w-[11%]">{href ? <Link href={href} title={r.evidence_reason ?? "Assess this"}>{cell}</Link> : cell}</td>;
                })}
                <td className="w-[11%] border-l-[1.5px] border-line pl-2">
                  {r.ai_verified ? <span className="block h-9 rounded-full bg-purple" title="Audited an AI-written query and fixed its defects" /> : r.assessable ? <Link href="/audit/a1_revenue_audit" className="block h-9 rounded-full border-[1.5px] border-dashed border-purple/40" title="Earn it in the AI-output audit" /> : <span className="block h-9 rounded-full bg-peach/70" />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="p-6 text-center text-ink-soft">Nothing matches these filters.</p>}
      </section>

      <section className="mt-16 grid gap-10 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <h2 className="display mb-2 text-3xl">Gaps, in priority order</h2>
          <p className="mb-6 text-sm text-ink-soft">priority = market weight × severity (weakness 1.0, unassessed 0.8, L1 0.6, stale 0.5, L2 0.3, L3 0)</p>
          <ol className="grid gap-2">
            {rows.filter((r) => r.priority > 0).slice(0, 10).map((r, i) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-full bg-white px-5 py-2.5 text-sm">
                <span className="mono w-6 text-ink-soft">{i + 1}</span>
                <span className="font-semibold">{r.label}</span>
                <Tag tone={r.state === "weakness" ? "orange" : r.state === "strength" ? "teal" : r.state === "stale" ? "stale" : "amber"}>{STATE_LABEL[r.state]}{r.level >= 2 ? ` L${r.level}` : ""}</Tag>
                <span className="mono text-ink-soft">{r.weight} × {r.severity} = {r.priority}</span>
                <span className="ml-auto">{r.task_href ? <Link className="font-medium text-orange-ink underline underline-offset-4" href={r.task_href}>{r.state === "weakness" ? "Retest" : r.level === 2 ? "Defend" : "Assess"}</Link> : <Link className="text-ink-soft underline underline-offset-4" href="/roadmap">Plan it</Link>}</span>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2 className="display mb-2 text-3xl">Market weight by state</h2>
          <p className="mb-4 text-sm text-ink-soft">Each bar is a competency&apos;s weight in the role graph, coloured by your evidence state.</p>
          <div className="h-[380px] rounded-[32px] bg-white p-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows.slice(0, 14)} layout="vertical" margin={{ left: 8, right: 16 }}>
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="label" width={150} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => [`weight ${v}`, ""]} />
                <Bar dataKey="weight" radius={[0, 999, 999, 0]}>
                  {rows.slice(0, 14).map((r) => <RCell key={r.id} fill={r.level === 3 ? "#8e2493" : COLOR[r.state] ?? "#f4a41c"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
    </div>
  );
}
