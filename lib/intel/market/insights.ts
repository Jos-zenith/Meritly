/**
 * Student-facing sentences generated from a snapshot. Rules:
 *   - every sentence names its denominator ("in 41 of the 62 ... postings collected");
 *   - no percentage when n < MIN_N: an explicit insufficient-data sentence instead;
 *   - comparisons say "more often" only when the 95% intervals do not overlap,
 *     otherwise "about as often (the difference is within sampling noise)";
 *   - scope (period, geography, segment, source, update date) is shown beside the
 *     sentences by the caller (SourceLine), never dropped.
 */
import { compareShares, MarketSnapshotV2, THRESHOLDS } from "./demand";

export interface Insight { kind: "insufficient" | "frequency" | "requirement" | "cooccurrence" | "comparison" | "entry"; text: string; competencies: string[] }

const pct = (x: number) => `${Math.round(x * 100)}%`;
const FAMILY: Record<string, string> = { data_analyst: "Data Analyst", backend_dev: "Backend Developer", ml_engineer: "AI/ML Engineer", frontend_fullstack: "Frontend / Full Stack" };

/** Pairs worth comparing when both appear (same kind of tool). */
export const COMPARE_PAIRS: [string, string][] = [["power_bi", "tableau"], ["python", "r_lang"], ["java", "nodejs"], ["react", "frontend_frameworks"], ["excel", "power_bi"]];

export function insights(s: MarketSnapshotV2, max = 6): Insight[] {
  const fam = FAMILY[s.scope.family] ?? s.scope.family;
  if (!s.displayable) {
    return [{ kind: "insufficient", competencies: [], text: `Insufficient data: only ${s.n} ${fam} postings in this segment were collected. Meritly shows percentages from ${THRESHOLDS.MIN_N} postings upward; the counts below are shown as counts only.` }];
  }
  const out: Insight[] = [];
  const by = new Map(s.competencies.map((c) => [c.id, c]));
  for (const c of s.competencies.slice(0, 2)) {
    out.push({ kind: "frequency", competencies: [c.id], text: `${c.label} appears in ${c.postings} of the ${s.n} ${fam} postings collected (${pct(c.share)}; 95% interval ${pct(c.ci95[0])}–${pct(c.ci95[1])}), from ${c.employers} different employers.` });
  }
  const top = s.competencies[0];
  if (top && top.postings >= THRESHOLDS.MIN_SUPPORT_FOR_CONFIDENT) out.push({ kind: "requirement", competencies: [top.id], text: `Of the ${top.postings} postings that mention ${top.label}, ${top.required} list it as a requirement, ${top.preferred} as preferred and ${top.mentioned} only mention it.` });
  const co = s.cooccurrence.find((x) => x.p_b_given_a >= 0.5);
  if (co) out.push({ kind: "cooccurrence", competencies: [co.a, co.b], text: `${by.get(co.b)?.label} is mentioned alongside ${by.get(co.a)?.label} in ${co.both} of the ${co.a_postings} postings that mention ${by.get(co.a)?.label}.` });
  for (const [a, b] of COMPARE_PAIRS) {
    const A = by.get(a), B = by.get(b);
    if (!A || !B || A.postings + B.postings < THRESHOLDS.MIN_SUPPORT_FOR_CONFIDENT) continue;
    const r = compareShares(A, B);
    const [hi, lo] = r === "lower" ? [B, A] : [A, B];
    out.push({ kind: "comparison", competencies: [a, b], text: r === "similar"
      ? `${A.label} (${A.postings} postings) and ${B.label} (${B.postings}) appear about as often in this sample; the difference is within sampling noise.`
      : `${hi.label} appears more often than ${lo.label} in this sample (${hi.postings} vs ${lo.postings} of ${s.n} postings).` });
    break;
  }
  const e = s.competencies.find((c) => c.entry && c.entry.share !== null);
  if (e?.entry) out.push({ kind: "entry", competencies: [e.id], text: `Among the ${e.entry.n} postings with explicit entry-level evidence (internship, fresher or 0–2 years), ${e.label} appears in ${e.entry.postings}.` });
  else if (s.scope.segment === "all" && s.competencies[0]?.entry) out.push({ kind: "entry", competencies: [], text: `Only ${s.competencies[0].entry.n} of these postings state entry-level requirements explicitly: too few to show a fresher-specific share.` });
  return out.slice(0, max);
}
