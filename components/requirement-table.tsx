import Link from "next/link";
import { Tag } from "@/components/ui/kit";
import { GAP_LABEL, type GapClass, type PathwayResult, type RequirementResult } from "@/lib/evidence/pathway";

const GAP_TONE: Record<GapClass, "teal" | "amber" | "orange" | "stale" | "ink" | "purple"> = {
  sufficient: "teal", insufficient_confidence: "amber", needs_reassessment: "amber", below_target: "amber",
  attempted_not_demonstrated: "orange", pending_review: "purple", not_demonstrated: "ink", out_of_scope: "stale",
};
const CRIT_LABEL = { critical: "Critical", important: "Important", supporting: "Supporting" } as const;

function evidenceLink(r: RequirementResult): { href: string; text: string } | null {
  const s = r.evaluation.supporting.at(-1) ?? r.evaluation.failures.at(-1) ?? r.evaluation.pending.at(-1);
  return s?.submission_id ? { href: `/results/${s.submission_id}`, text: s.outcome === "passed" ? "supporting work" : "latest attempt" } : null;
}

/** Server component: one row per pathway requirement, every number explained in words. */
export function RequirementTable({ result, showActions = true }: { result: PathwayResult; showActions?: boolean }) {
  const groups = (["critical", "important", "supporting"] as const).map((c) => [c, result.requirements.filter((r) => r.requirement.criticality === c)] as const);
  return (
    <div className="grid gap-10">
      {groups.map(([crit, rows]) => rows.length > 0 && (
        <div key={crit}>
          <p className="eyebrow mb-3 text-ink">{CRIT_LABEL[crit]} · {result.counts[crit].met} of {result.counts[crit].in_scope} in scope met{result.counts[crit].total > result.counts[crit].in_scope ? ` · ${result.counts[crit].total - result.counts[crit].in_scope} not yet assessable` : ""}</p>
          <div className="grid gap-3">
            {rows.map((r) => {
              const link = evidenceLink(r);
              const e = r.evaluation;
              return (
                <details key={r.requirement.competency} className="rounded-[24px] bg-white px-6 py-4" id={`req-${r.requirement.competency}`}>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="font-semibold">{r.label}</span>
                    <Tag tone={GAP_TONE[r.gap]} solid={r.gap === "sufficient"}>{GAP_LABEL[r.gap]}</Tag>
                    <span className="text-sm">Level {e.level} now · level {r.requirement.target_level} required</span>
                    {e.confidence && <Tag tone={e.confidence === "low" ? "amber" : "ink"} title={e.confidence_reasons.join(" ")}>confidence {e.confidence}</Tag>}
                    {r.priority_rank !== null && r.in_scope && r.gap !== "pending_review" && <Tag tone="orange">priority {r.priority_rank}</Tag>}
                    {e.conflicting.length > 0 && <Tag tone="amber">conflicting evidence</Tag>}
                  </summary>
                  <div className="mt-3 grid gap-2 text-sm">
                    <p><b>Why this level:</b> {e.why}</p>
                    {e.why_not_higher && <p><b>Why not higher:</b> {e.why_not_higher}</p>}
                    {e.confidence_reasons.length > 0 && <p className="text-ink-soft"><b>Confidence:</b> {e.confidence_reasons.join(" ")}</p>}
                    <p className="text-ink-soft"><b>Why it matters:</b> {r.requirement.rationale}</p>
                    <p className="text-ink-soft"><b>Evidence:</b> {r.gap_evidence} {link && <Link className="underline" href={link.href}>{link.text}</Link>}</p>
                    {r.priority_reasons.length > 0 && <ul className="list-disc pl-5 text-ink-soft">{r.priority_reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
                    {showActions && r.action.kind !== "none" && (
                      <div className="rounded-[18px] bg-peach px-4 py-3">
                        <p className="font-semibold">{r.action.title}</p>
                        <ul className="list-disc pl-5">{r.action.steps.map((s) => <li key={s}>{s}</li>)}</ul>
                        <p className="mt-1 text-xs text-ink-soft"><b>Done when:</b> {r.action.completion_criteria}</p>
                        {r.action.href && <Link className="mt-1 inline-flex min-h-6 items-center text-sm underline" href={r.action.href}>Go to the assessment</Link>}
                      </div>
                    )}
                    {r.action.kind === "none" && r.gap === "out_of_scope" && <p className="text-xs text-ink-soft">{r.action.completion_criteria}</p>}
                  </div>
                </details>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
