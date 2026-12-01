/**
 * Experience classification: internship | fresher | 0_2 | 2_5 | senior | unknown.
 *
 * Evidence, strongest first:
 *   1. explicit years in the text ("0-1 years", "2+ years of experience", "minimum 3 years")
 *        min 0 & max <= 1 -> fresher; min 0 (other max) or min 1 -> 0_2; min 2-4 -> 2_5; min >= 5 -> senior
 *   2. internship: "intern"/"internship" in the title (high) or contract/stipend wording (medium)
 *   3. explicit fresher phrases ("freshers", "entry level", "no experience required", "2025 batch")
 *   4. a senior title word (Senior, Lead, Manager...) -> senior, medium confidence
 * A title word such as "Junior", "Associate" or "Trainee" alone is NOT enough: the class stays
 * "unknown" and the hint is kept in notes.
 */
import type { Confidence, ExperienceClass, PostingRecord } from "./types";

const YEARS = [
  // "0-2 years", "1 to 3 yrs", "2+ years", "3 plus years", "1.5 years" ... followed by experience within 60 chars
  /(\d{1,2}(?:\.\d)?)\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*(\d{1,2}(?:\.\d)?))?\s*\+?\s*(?:years?|yrs?)(?:'|’)?(?:\s*of)?[^.\n]{0,60}?\b(?:experience|exp\b|work(?:ing)? experience)/gi,
  // "experience: 0-2 years", "experience of 3+ years", "minimum 2 years experience"
  /\b(?:experience|exp)\s*(?:of|:|-|required|requirement)?\s*(?:minimum|min\.?|at least)?\s*(\d{1,2}(?:\.\d)?)\s*(?:(?:-|–|to)\s*(\d{1,2}(?:\.\d)?))?\s*\+?\s*(?:years?|yrs?)/gi,
  /\b(?:minimum|min\.?|at least)\s*(?:of\s*)?(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)/gi,
];
const FRESHER = /\b(freshers?(?: can apply| welcome| are welcome)?|fresh graduates?|entry[\s-]level|no (?:prior |previous )?(?:work )?experience (?:is )?(?:required|needed)|zero experience|0 years?(?: of)? experience|recent(?:ly)? graduated?|recent graduates?|graduate trainee|campus (?:hire|hiring|recruitment)|(?:20(?:2[3-7]))\s*(?:pass[\s-]?outs?|batch|graduates?))\b/i;
const INTERN_TITLE = /\b(intern|internship|interns)\b/i;
const INTERN_TEXT = /\b(internship|stipend|summer intern|intern(?:s)? will)\b/i;
const SENIOR = /\b(senior|sr\.?|lead|principal|staff|manager|head|director|architect|vp|vice president|chief)\b/i;
const ENTRY_HINT = /\b(junior|jr\.?|associate|trainee|graduate|apprentice|entry)\b/i;

export function experienceRange(text: string): { min: number; max: number | null; evidence: string; distinctMins: number } | null {
  const t = text.replace(/[–—]/g, "-");
  const found: { min: number; max: number | null; at: number; len: number }[] = [];
  for (const re of YEARS) {
    re.lastIndex = 0;
    for (const m of t.matchAll(re)) {
      const min = Number(m[1]);
      const max = m[2] !== undefined ? Number(m[2]) : null;
      if (min > 25 || (max !== null && (max > 30 || max < min))) continue;
      found.push({ min, max, at: m.index!, len: m[0].length });
    }
  }
  if (!found.length) return null;
  const best = found.sort((a, b) => a.min - b.min || a.at - b.at)[0];
  const s = Math.max(0, best.at - 20);
  return { min: best.min, max: best.max, evidence: t.slice(s, best.at + Math.min(best.len, 100)).replace(/\s+/g, " ").trim(), distinctMins: new Set(found.map((f) => f.min)).size };
}

export function classifyExperience(title: string, text: string, contract?: { time?: string | null; type?: string | null }): PostingRecord["experience"] {
  const notes: string[] = [];
  const r = experienceRange(text);
  const intern = INTERN_TITLE.test(title);
  if (intern) {
    if (r && r.min >= 2) notes.push(`conflict: internship title but ${r.min}+ years stated`);
    return { class: "internship", min_years: r?.min ?? null, max_years: r?.max ?? null, method: "title_rule", confidence: r && r.min >= 2 ? "medium" : "high", evidence: title, notes };
  }
  if (r) {
    const cls: ExperienceClass = r.min >= 5 ? "senior" : r.min >= 2 ? "2_5" : r.min === 0 && r.max !== null && r.max <= 1 ? "fresher" : "0_2";
    const conf: Confidence = r.distinctMins > 2 ? "medium" : "high";
    if (r.distinctMins > 1) notes.push(`${r.distinctMins} different year requirements in the text; the lowest is used`);
    if (cls !== "senior" && SENIOR.test(title)) notes.push("senior title word with a low year requirement");
    return { class: cls, min_years: r.min, max_years: r.max, method: "explicit_years", confidence: conf, evidence: r.evidence.slice(0, 160), notes };
  }
  if (/intern/i.test(contract?.type ?? "") || INTERN_TEXT.test(text)) {
    const m = text.match(INTERN_TEXT)!;
    return { class: "internship", min_years: null, max_years: null, method: "contract", confidence: "medium", evidence: m ? m[0] : contract?.type ?? null, notes };
  }
  const f = text.match(FRESHER) ?? title.match(FRESHER);
  if (f) return { class: "fresher", min_years: 0, max_years: null, method: "explicit_phrase", confidence: "high", evidence: f[0], notes };
  if (SENIOR.test(title)) return { class: "senior", min_years: null, max_years: null, method: "title_rule", confidence: "medium", evidence: title.match(SENIOR)![0], notes };
  const h = title.match(ENTRY_HINT);
  if (h) notes.push(`title word "${h[0]}" suggests entry level but is not treated as evidence`);
  return { class: "unknown", min_years: null, max_years: null, method: "none", confidence: "low", evidence: null, notes };
}

export const ENTRY_CLASSES: ExperienceClass[] = ["internship", "fresher", "0_2"];
