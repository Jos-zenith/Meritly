/**
 * Deterministic one-line profile parser, so a student (or a judge) can type
 * "B.Tech CS 2nd year, interests AI and problem solving, skills Python and basic
 * maths, goal Not sure" and get a pre-filled onboarding form. No LLM involved.
 */
import type { Taxonomy } from "./graph";
import { buildIndex, mapSkill } from "@/lib/market/taxonomy-map";
import { INTEREST_OPTIONS } from "@/lib/tasks/taste";

export interface ParsedProfile {
  education: string | null;
  year: number | null;
  interests: string[];
  claimed_skills: string[];
  target_role: string | null | "not_sure";
  hours_per_week: number | null;
  target_weeks: number | null;
}

const ROLE_PATTERNS: [string, RegExp][] = [
  ["not_sure", /\b(not sure|unsure|don'?t know|undecided|confused|no idea)\b/i],
  ["ml_engineer", /\b(ai\s*\/\s*ml|ml engineer|machine learning|ai engineer|data scien)/i],
  ["data_analyst", /\b(data analy|business analy|analytics)/i],
  ["frontend_fullstack", /\b(full[\s-]?stack|front[\s-]?end|web developer|react developer)/i],
  ["backend_dev", /\b(back[\s-]?end|java developer|api developer|server[\s-]side)/i],
];

const INTEREST_PATTERNS: [string, RegExp][] = [
  ["AI", /\b(ai|artificial intelligence|machine learning|ml)\b/i],
  ["Problem solving", /\bproblem[\s-]solving\b/i],
  ["Data & numbers", /\b(data|numbers|analytics)\b/i],
  ["Business", /\bbusiness\b/i],
  ["Maths", /\b(maths?|mathematics|statistics)\b/i],
  ["Building apps", /\b(building apps|apps|web|development)\b/i],
  ["Systems & APIs", /\b(systems|apis?|backend)\b/i],
  ["Design & UI", /\b(design|ui|ux)\b/i],
];

const ORD: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, final: 4, last: 4 };

/** Split "Python and basic maths" / "HTML, CSS and JS" into skill phrases. */
const phrases = (s: string) => s.split(/,|\band\b|\/|&|\+/i).map((x) => x.replace(/\b(basic|basics of|good|strong|some|knowledge of|skills?)\b/gi, "").trim()).filter(Boolean);

export function parseProfileText(text: string, tax: Taxonomy): ParsedProfile {
  const t = ` ${text} `;
  const idx = buildIndex(tax);
  const edu = t.match(/\b(b\.?\s?tech|b\.?\s?e\b|bca|mca|b\.?\s?sc|m\.?\s?sc|m\.?\s?tech|bba|b\.?com|mba|diploma)[^,;]*/i);
  const yearM = t.match(/\b(first|second|third|fourth|final|last|1st|2nd|3rd|4th)\s+year\b/i) ?? t.match(/\byear\s*(\d)\b/i);
  const year = yearM ? (ORD[yearM[1].toLowerCase()] ?? (Number(yearM[1]) || null)) : null;

  // Interests: only from an "interests ..." clause when present, else nothing (avoid over-matching).
  const intClause = t.match(/interest(?:s|ed in)?\s*[:\-]?\s*([^.;]*?)(?=,\s*(?:skills?|goal|target|with|\d)|\.|;|$)/i)?.[1] ?? "";
  const interests = INTEREST_PATTERNS.filter(([, re]) => re.test(intClause)).map(([k]) => k).filter((k) => (INTEREST_OPTIONS as readonly string[]).includes(k));

  // Skills: from "skills ..." or "with ..." clauses.
  const skillClause = [
    t.match(/skills?\s*[:\-]?\s*([^.;]*?)(?=,\s*(?:goal|target|interest|\d)|\.|;|$)/i)?.[1],
    t.match(/\bwith\s+([^.;]*?)(?=,\s*\d|,\s*(?:goal|target)|\.|;|$)/i)?.[1],
  ].filter(Boolean).join(", ");
  const claimed = [...new Set(phrases(skillClause).map((p) => mapSkill(p, idx)).filter((x): x is string => !!x))];

  const goalClause = t.match(/(?:goal|target|aim|want to be(?:come)?)\s*[:\-]?\s*["']?([^,.;"']+)/i)?.[1] ?? t;
  let target: ParsedProfile["target_role"] = null;
  for (const [role, re] of ROLE_PATTERNS) if (re.test(goalClause)) { target = role; break; }
  if (!target) for (const [role, re] of ROLE_PATTERNS.slice(1)) if (re.test(t)) { target = role; break; }

  const hours = t.match(/(\d{1,2})\s*(?:hours?|hrs?|h)\s*(?:a|per|\/)?\s*week/i);
  const weeks = t.match(/(\d{1,2})\s*weeks?\b(?!\s*(?:a|per)\b)/i);
  return {
    education: edu ? edu[0].trim().replace(/\s+/g, " ") : null,
    year,
    interests,
    claimed_skills: claimed,
    target_role: target,
    hours_per_week: hours ? Number(hours[1]) : null,
    target_weeks: weeks ? Number(weeks[1]) : null,
  };
}
