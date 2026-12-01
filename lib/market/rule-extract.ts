/**
 * Deterministic rule-based JD extractor. Used when no LLM key is configured,
 * and labelled as such (extraction_method = "rules"). It only reports skills
 * whose alias literally appears in the text, with the matching line as evidence.
 *
 * Section cues decide required vs preferred vs responsibilities; unsectioned
 * mentions with no cue count as "mentioned" (weight 0.3), the conservative choice.
 */
import type { Taxonomy } from "@/lib/engine/graph";
import type { JdExtraction } from "@/lib/llm/prompts/extract-jd";
import { experienceMinYears, isBlurb } from "./normalise";
import { scrubPII } from "./scrub";

type Section = "required" | "preferred" | "responsibilities" | "other";

export const H_REQ = /^(?:(?:key|job|basic|minimum|essential|core|technical|desired|required|must[\s-]have)\s+)?(requirements?|qualifications?|must[\s-]haves?|what you(?:'ll)? need|what you bring|what we(?:'re)? looking for|skills?|skill ?set|competencies|experience|you have|who you are|eligibility|desired profile|candidate profile|required)\b/i;
export const H_PREF = /^(preferred|nice[\s-]to[\s-]have|good[\s-]to[\s-]have|bonus|plus|desirable|preferred qualifications|added advantage)\b/i;
export const H_RESP = /^(?:(?:key|job|primary|main)\s+|roles? (?:and|&) )?(responsibilities|accountabilities|what you(?:'ll| will)? do|duties|the role|your role|role overview|role purpose|day[\s-]to[\s-]day|job description|job summary|about the (?:role|job))\b/i;
export const H_OTHER = /^(about (?:us|the company|the team)|company overview|benefits|perks|why join|life at|what we offer|equal opportunity|education|location|additional information|how to apply)\b/i;
export const CUE_REQ = /\b(must|required|requirement|mandatory|strong|proficien|expert|hands[\s-]on|solid|good (?:knowledge|understanding|command)|working knowledge|experience (?:in|with)|knowledge of|skilled in|expertise)\b/i;
export const CUE_PREF = /\b(preferred|good to have|nice to have|plus|bonus|advantage|desirable|familiarity|exposure to|is a plus)\b/i;
export const ASSESS = /\b(assessment|online test|written test|coding (?:test|round|challenge)|technical (?:test|round)|case study|aptitude|assignment|take[\s-]home)\b/i;
/**
 * Salary text needs an explicit pay keyword (a currency sign alone is not enough) and
 * must not be a benefit or company figure. Fixes false positives such as
 * "anniversary gift of INR 1500", "Mediclaim coverage of INR 500,000", "crossed ₹200 Cr in revenue".
 */
const SALARY = /\b(salary|ctc|lpa|stipend|compensation|pay ?scale|package|per annum|p\.a\.|lakhs? per|lacs? p\.?a)\b/i;
const NOT_SALARY = /\b(insurance|mediclaim|gift|anniversary|birthday|revenue|turnover|crore|cr\b|funding|raised|valuation|reimburse\w*|allowance|voucher|referral|bonus|coverage)\b/i;
export const isSalaryLine = (l: string) => SALARY.test(l) && !NOT_SALARY.test(l) && /\d/.test(l);
const EDU = /\b(b\.?\s?tech|b\.?\s?e\b|bca|mca|b\.?\s?sc|m\.?\s?sc|m\.?\s?tech|bachelor'?s?|master'?s?|graduate|degree|mba|b\.?com)\b/i;
const BEHAV = /\b(communication|team ?player|collaborat|ownership|curious|curiosity|attention to detail|self[\s-]starter|stakeholder|problem[\s-]solving|learn quickly|eager to learn)\b/i;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function aliasRegex(alias: string): RegExp | null {
  if (alias.length <= 2) {
    // Short aliases only in upper case as standalone tokens (R, ML, JS, TS).
    if (!/^[a-z]+$/i.test(alias) || alias.toLowerCase() === "go") return null;
    return new RegExp(`(?<![A-Za-z0-9])${esc(alias.toUpperCase())}(?![A-Za-z0-9])`);
  }
  return new RegExp(`(?<![A-Za-z0-9])${esc(alias)}(?![A-Za-z0-9])`, "i");
}

function clauseAt(line: string, at: number): string {
  const start = Math.max(line.lastIndexOf(". ", at), line.lastIndexOf("; ", at)) + 1;
  const ends = [line.indexOf(". ", at), line.indexOf("; ", at)].filter((x) => x >= 0);
  return line.slice(start, ends.length ? Math.min(...ends) + 1 : line.length);
}

function span(line: string, m: RegExpExecArray): string {
  if (line.length <= 80) return line;
  const start = Math.max(0, m.index - 30);
  return line.slice(start, start + 80);
}

export function ruleExtract(text: string, tax: Taxonomy): JdExtraction {
  const lines = text.split(/\n+/).map((l) => l.replace(/^[\s•●▪◦\-*–·]+/, "").trim()).filter(Boolean);
  let section: Section = "other";
  const sectionOf: Section[] = [];
  for (const l of lines) {
    const head = l.length < 70 ? l.replace(/[:\-–]+$/, "") : "";
    if (head && H_OTHER.test(head)) section = "other";
    else if (head && H_PREF.test(head)) section = "preferred";
    else if (head && H_REQ.test(head)) section = "required";
    else if (head && H_RESP.test(head)) section = "responsibilities";
    sectionOf.push(section);
  }

  const required: JdExtraction["required_skills"] = [];
  const preferred: JdExtraction["preferred_skills"] = [];
  const mentioned: string[] = [];
  const assessments: string[] = [];
  const aiReq: string[] = [];

  // Scan EVERY line and keep the strongest classification per skill (required > preferred > mentioned).
  // An explicit "preferred / plus / good to have / not required" on the line beats the section heading.
  // Degree lines ("Bachelor's in Mathematics") describe education, not skills, and are skipped.
  const DEGREE_LINE = /\b(degree|bachelor'?s?|master'?s?|graduate|b\.?\s?tech|b\.?\s?e\.|mca|bca)\b/i;
  const NOT_SKILL_CUE = /\b(experience|knowledge|skill|proficien|familiar|hands[\s-]on)\b/i;
  const rank = { required: 3, preferred: 2, mentioned: 1 } as const;
  for (const s of tax.skills) {
    const regs = [s.label, ...s.aliases].map(aliasRegex).filter((r): r is RegExp => !!r);
    let best: { kind: keyof typeof rank; span: string } | null = null;
    for (let i = 0; i < lines.length; i++) {
      if (DEGREE_LINE.test(lines[i]) && !NOT_SKILL_CUE.test(lines[i])) continue;
      for (const re of regs) {
        const m = re.exec(lines[i]);
        if (!m) continue;
        const sec = sectionOf[i];
        // Cues are read from the sentence containing the match, not the whole line.
        const clause = clauseAt(lines[i], m.index);
        const kind: keyof typeof rank = CUE_PREF.test(clause) || sec === "preferred" ? "preferred" : sec === "required" || CUE_REQ.test(clause) ? "required" : "mentioned";
        if (!best || rank[kind] > rank[best.kind]) best = { kind, span: span(lines[i], m) };
        if (ASSESS.test(lines[i])) assessments.push(`${s.label} (${lines[i].match(ASSESS)![0]})`);
        break;
      }
    }
    if (!best) continue;
    const item = { name: s.label, evidence_span: best.span };
    if (best.kind === "required") required.push(item);
    else if (best.kind === "preferred") preferred.push(item);
    else mentioned.push(s.label);
    if (s.id === "genai") aiReq.push(scrubPII(item.evidence_span));
  }

  const responsibilities = lines.filter((_, i) => sectionOf[i] === "responsibilities" && !H_RESP.test(lines[i]) && !isBlurb(lines[i])).slice(0, 6).map((l) => scrubPII(l.length > 120 ? l.slice(0, 117) + "…" : l));
  const salaryLine = lines.find(isSalaryLine);
  const minYears = experienceMinYears(text);
  return {
    role_guess: "other",
    experience_min_years: minYears,
    experience_max_years: null,
    required_skills: required,
    preferred_skills: preferred,
    tools: mentioned,
    responsibilities,
    behavioural: [...new Set(lines.map((l) => l.match(BEHAV)?.[0]?.toLowerCase()).filter((x): x is string => !!x))].slice(0, 5),
    ai_requirements: aiReq,
    assessments_disclosed: [...new Set(assessments)],
    salary_text: salaryLine ? scrubPII(salaryLine.slice(0, 100)) : null,
    education_gates: [...new Set(lines.filter((l) => EDU.test(l)).map((l) => l.match(EDU)![0]))].slice(0, 4),
  };
}
