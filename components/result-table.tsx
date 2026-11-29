import type { Cell } from "@/lib/grader/types";

export function ResultTable({ columns, rows, max = 8, caption }: { columns: string[]; rows: Cell[][]; max?: number; caption?: string }) {
  return (
    <div className="overflow-x-auto rounded-[20px] bg-white">
      <table className="data-table mono">
        {caption && <caption className="px-3 pt-2 text-left font-sans text-xs text-ink-soft">{caption}</caption>}
        <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, max).map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={c === null ? "text-orange-ink" : ""}>{c === null ? "NULL" : String(c)}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > max && <p className="px-3 pb-2 text-xs text-ink-soft">…{rows.length - max} more rows</p>}
      {!rows.length && <p className="px-3 pb-3 text-xs text-ink-soft">No rows.</p>}
    </div>
  );
}
