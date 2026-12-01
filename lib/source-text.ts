import type { SourceInfo } from "@/lib/services/market";
import { fmtDate } from "@/lib/ui";

/** "Source: LinkedIn … · retrieved 29 Nov 2026 · n = 51 postings (India, …) posted … · rule-extracted" */
export function sourceText(s: SourceInfo): string {
  const ret = s.retrieved ? (s.retrieved.from === s.retrieved.to ? fmtDate(s.retrieved.from) : `${fmtDate(s.retrieved.from)} – ${fmtDate(s.retrieved.to)}`) : "—";
  const posted = s.posted ? ` posted ${fmtDate(s.posted.from)} – ${fmtDate(s.posted.to)}` : "";
  return `Source: ${s.source} · retrieved ${ret} · n = ${s.n} unique postings (${s.geography}, ${s.segment})${posted}${s.method ? ` · ${s.method}` : ""}`;
}
