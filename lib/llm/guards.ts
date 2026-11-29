/**
 * Hallucination guards for LLM-judged work (6.6). Pure functions, unit-tested.
 *
 * 1. Quote guard: every evidence quote must be a verbatim substring of the
 *    student's text (whitespace/quote-style normalised). A positive score
 *    without a verified quote is discarded and confidence drops to low.
 * 2. Double judge: two independent runs (criterion order shuffled). Any
 *    criterion differing by > 1, or totals differing by > 2 => low confidence,
 *    "needs human review", and evidence is not upgraded.
 * Final per-criterion score = the LOWER of the two runs (conservative).
 */
import type { Confidence } from "@/lib/engine/types";

export const normText = (s: string) =>
  s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();

export function isVerbatim(quote: string, source: string): boolean {
  const q = normText(quote).replace(/^["']|["']$/g, "").replace(/\.\.\.$|…$/g, "").trim();
  return q.length >= 3 && normText(source).includes(q);
}

export interface JudgedCriterion {
  id: string;
  score: number;
  evidence_quotes: string[];
  rationale: string;
}

export interface GuardedCriterion {
  id: string;
  /** null = discarded by the quote guard */
  score: number | null;
  scores: [number | null, number | null];
  evidence_quotes: string[];
  rationale: string;
  quote_failed: boolean;
}

/** Apply the quote guard to one judge run. Score 0 needs no quote. */
export type GuardedRun = Omit<JudgedCriterion, "score"> & { score: number | null; quote_failed: boolean };

export function quoteGuard(run: JudgedCriterion[], submission: string): { criteria: GuardedRun[]; anyFailed: boolean } {
  let anyFailed = false;
  const criteria = run.map((c) => {
    const score = Math.max(0, Math.min(2, Math.round(c.score)));
    if (score === 0) return { ...c, score, quote_failed: false };
    const ok = c.evidence_quotes.length > 0 && c.evidence_quotes.every((q) => isVerbatim(q, submission));
    if (!ok) anyFailed = true;
    return { ...c, score: ok ? score : null, quote_failed: !ok };
  });
  return { criteria, anyFailed };
}

export interface DoubleJudgeResult {
  criteria: GuardedCriterion[];
  total: number;
  max: number;
  confidence: Confidence;
  needs_review: boolean;
  reasons: string[];
}

export function combineRuns(a: JudgedCriterion[], b: JudgedCriterion[], submission: string, ids: string[]): DoubleJudgeResult {
  const ga = quoteGuard(a, submission), gb = quoteGuard(b, submission);
  const reasons: string[] = [];
  if (ga.anyFailed || gb.anyFailed) reasons.push("A quoted piece of evidence was not found word-for-word in the submission, so that score was discarded.");
  const find = (g: typeof ga, id: string) => g.criteria.find((c) => c.id === id);
  const criteria: GuardedCriterion[] = ids.map((id) => {
    const x = find(ga, id), y = find(gb, id);
    const sa = x?.score ?? null, sb = y?.score ?? null;
    if (!x || !y) reasons.push(`The judge did not score criterion "${id}" in both runs.`);
    const vals = [sa, sb].filter((v): v is number => v !== null);
    return {
      id,
      score: vals.length === 2 ? Math.min(vals[0], vals[1]) : null,
      scores: [sa, sb],
      evidence_quotes: [...new Set([...(x?.quote_failed ? [] : x?.evidence_quotes ?? []), ...(y?.quote_failed ? [] : y?.evidence_quotes ?? [])])].slice(0, 3),
      rationale: x?.rationale ?? y?.rationale ?? "",
      quote_failed: !!(x?.quote_failed || y?.quote_failed),
    };
  });
  for (const c of criteria) {
    const [p, q] = c.scores;
    if (p !== null && q !== null && Math.abs(p - q) > 1) reasons.push(`The two independent judgements of "${c.id}" disagreed by more than 1 point.`);
  }
  const tot = (g: typeof ga) => g.criteria.reduce((s, c) => s + (c.score ?? 0), 0);
  if (Math.abs(tot(ga) - tot(gb)) > 2) reasons.push("The two judgement totals differ by more than 2 points.");
  const low = reasons.length > 0;
  return {
    criteria,
    total: criteria.reduce((s, c) => s + (c.score ?? 0), 0),
    max: ids.length * 2,
    confidence: low ? "low" : "medium",
    needs_review: low,
    reasons,
  };
}

/** Deterministic shuffle (so the two judge runs see different criterion orders, reproducibly). */
export function shuffled<T>(xs: T[], seed: number): T[] {
  const a = [...xs];
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const wordCount = (s: string) => (s.trim().match(/\S+/g) ?? []).length;
