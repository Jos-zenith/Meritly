import type { CompetencyDemand, MarketSnapshotV2 } from "@/lib/intel/market/demand";
import { Tag } from "@/components/ui/kit";
import { cn, fmtDate } from "@/lib/ui";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const CONF_TONE = { high: "teal", medium: "amber", low: "orange", insufficient: "stale" } as const;

/**
 * Demand evidence per competency. Shares appear only when the snapshot is displayable
 * (n >= MIN_N); otherwise counts only. Each concept has its own column, never blended.
 */
export function DemandTable({ snap, limit = 20 }: { snap: MarketSnapshotV2; limit?: number }) {
  const rows = snap.competencies.slice(0, limit);
  const showShare = snap.displayable;
  return (
    <div className="overflow-x-auto rounded-[28px] bg-white p-2">
      <table className="data-table text-sm">
        <thead>
          <tr>
            <th>Competency</th>
            <th>In postings{showShare ? " (95% interval)" : ""}</th>
            <th>Required · preferred · mentioned</th>
            <th>Employers</th>
            {snap.scope.segment === "all" && <th>Explicit entry-level</th>}
            <th title="Share in this role's postings divided by share in all other collected postings">vs other roles</th>
            <th>Newest · median age</th>
            <th>Confidence</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => <Row key={c.id} c={c} n={snap.n} showShare={showShare} entryCol={snap.scope.segment === "all"} />)}
        </tbody>
      </table>
      {snap.competencies.length > limit && <p className="px-3 py-2 text-xs text-ink-soft">{snap.competencies.length - limit} more competencies appear in fewer postings.</p>}
    </div>
  );
}

function Row({ c, n, showShare, entryCol }: { c: CompetencyDemand; n: number; showShare: boolean; entryCol: boolean }) {
  return (
    <tr>
      <td className="font-medium">{c.label}</td>
      <td className="mono whitespace-nowrap">
        {c.postings} of {n}
        {showShare && <span className="text-ink-soft"> · {pct(c.share)} ({pct(c.ci95[0])}–{pct(c.ci95[1])})</span>}
      </td>
      <td className="mono whitespace-nowrap">{c.required} · {c.preferred} · {c.mentioned}</td>
      <td className="mono">{c.employers}</td>
      {entryCol && <td className="mono whitespace-nowrap">{c.entry ? (c.entry.share !== null ? `${c.entry.postings} of ${c.entry.n}` : <span className="text-ink-soft">{c.entry.postings} of {c.entry.n} (too few)</span>) : "—"}</td>}
      <td className="mono whitespace-nowrap">{c.lift ? (c.lift.value !== null ? `${c.lift.value}×` : <span className="text-ink-soft">only here</span>) : <span className="text-ink-soft">—</span>}</td>
      <td className="whitespace-nowrap text-ink-soft">{fmtDate(c.freshness.newest)}{c.freshness.median_age_days !== null ? ` · ${c.freshness.median_age_days} d` : ""}</td>
      <td><Tag tone={CONF_TONE[c.confidence.level]} title={c.confidence.reasons.join("; ")}>{c.confidence.level}</Tag></td>
    </tr>
  );
}

export function SegmentLinks({ role, current, options }: { role: string; current: string; options: { segment: string; label: string; n: number; displayable: boolean }[] }) {
  return (
    <nav aria-label="Experience segment" className="flex flex-wrap gap-2">
      {options.map((o) => (
        <a key={o.segment} href={`/market/${role}?segment=${o.segment}`} aria-current={o.segment === current ? "page" : undefined}
          className={cn("tag", o.segment === current ? "tone-ink" : "tone-stale")}>
          {o.label} · n = {o.n}{o.displayable ? "" : " (insufficient)"}
        </a>
      ))}
    </nav>
  );
}
