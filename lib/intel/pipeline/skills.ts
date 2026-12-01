/**
 * Skill extraction (rules, extractor version in VERSIONS.extractor).
 *
 * 1. Split the description into lines and track the section each line is in
 *    (requirements / preferred / responsibilities / other), using the heading
 *    patterns of the existing rule extractor.
 * 2. Run the alias matcher on each line. Ambiguous aliases need context.
 * 3. Class per mention: an explicit "preferred / plus / good to have" in the
 *    clause or a preferred section wins; then a requirements section or a
 *    requirement cue ("must", "strong", "experience in"); otherwise "mentioned".
 * 4. Confidence per mention = match score x section factor:
 *      unambiguous literal 0.9 | pattern 0.8 | context-validated ambiguous 0.7
 *      x 1.0 in requirements/preferred/responsibilities, 0.75 in other sections, 0.6 in a company blurb
 *    high >= 0.8, medium >= 0.6, low < 0.6. Only high/medium are counted in aggregates;
 *    low ones are kept on the record and reported, never hidden.
 * Degree lines ("Bachelor's in Mathematics") are skipped: they state education, not skills.
 */
import { AliasMatcher, isAccepted } from "@/lib/intel/competency/matcher";
import { isBlurb } from "@/lib/market/normalise";
import { CUE_PREF, CUE_REQ, H_OTHER, H_PREF, H_REQ, H_RESP } from "@/lib/market/rule-extract";
import { scrubPII } from "@/lib/market/scrub";
import type { Confidence, PostingRecord, PostingSkill, Section, SkillClass, SkillMention } from "./types";

const DEGREE_LINE = /\b(degree|bachelor'?s?|master'?s?|graduate|b\.?\s?tech|b\.?\s?e\.|mca|bca|m\.?\s?sc|b\.?\s?sc)\b/i;
const SKILL_CUE = /\b(experience|knowledge|skill|proficien|familiar|hands[\s-]on)\b/i;
const BASE: Record<SkillMention["validation"], number> = { unambiguous: 0.9, pattern: 0.8, context_validated: 0.7 };
const RANK: Record<SkillClass, number> = { required: 3, preferred: 2, mentioned: 1 };
const STOP = new Set(["and", "or", "with", "etc", "the", "a", "an", "in", "of", "to", "for", "on", "skills", "tools", "knowledge", "experience", "good", "strong", "ability", "understanding", "proficiency", "excellent", "basic", "advanced", "working", "hands-on", "familiarity", "must", "should", "preferred", "required", "plus", "years", "year"]);

const PLACE = /^(india|remote|hybrid|onsite|on-site|bengaluru|bangalore|pune|mumbai|hyderabad|chennai|delhi|new delhi|noida|gurugram|gurgaon|kolkata|ahmedabad|kochi|coimbatore|jaipur|chandigarh|indore)$/i;

export const band =(score: number): Confidence => (score >= 0.8 ? "high" : score >= 0.6 ? "medium" : "low");

function clauseAt(line: string, at: number): string {
  const start = Math.max(line.lastIndexOf(". ", at), line.lastIndexOf("; ", at)) + 1;
  const ends = [line.indexOf(". ", at), line.indexOf("; ", at)].filter((x) => x >= 0);
  return line.slice(start, ends.length ? Math.min(...ends) + 1 : line.length);
}

function excerpt(line: string, start: number, end: number, max = 180): string {
  if (line.length <= max) return scrubPII(line);
  const s = Math.max(0, Math.min(start - 60, line.length - max));
  return scrubPII((s > 0 ? "…" : "") + line.slice(s, s + max).trim() + (s + max < line.length ? "…" : ""));
}

export function sectionLines(text: string): { line: string; section: Section; blurb: boolean }[] {
  const lines = text.split(/\n+/).map((l) => l.replace(/^[\s•●▪◦\-*–·]+/, "").trim()).filter(Boolean);
  let section: Section = "other";
  return lines.map((l) => {
    const head = l.length < 70 ? l.replace(/[:\-–]+$/, "") : "";
    if (head && H_OTHER.test(head)) section = "other";
    else if (head && H_PREF.test(head)) section = "preferred";
    else if (head && H_REQ.test(head)) section = "required";
    else if (head && H_RESP.test(head)) section = "responsibilities";
    return { line: l, section, blurb: isBlurb(l) };
  });
}

export function extractSkills(text: string, matcher: AliasMatcher): Pick<PostingRecord, "skills" | "rejected_mentions" | "unmapped_terms"> {
  const per = new Map<string, SkillMention[]>();
  const rejected: PostingRecord["rejected_mentions"] = [];
  const unmapped = new Set<string>();
  for (const { line, section, blurb } of sectionLines(text)) {
    if (DEGREE_LINE.test(line) && !SKILL_CUE.test(line)) continue;
    const matches = matcher.match(line);
    for (const m of matches) {
      if (!isAccepted(m)) {
        if (rejected.length < 25) rejected.push({ competency_id: m.competency_id, alias: m.alias, validation: m.validation, excerpt: excerpt(line, m.start, m.end, 120) });
        continue;
      }
      const clause = clauseAt(line, m.start);
      const cls: SkillClass = CUE_PREF.test(clause) || section === "preferred" ? "preferred" : section === "required" || CUE_REQ.test(clause) ? "required" : "mentioned";
      const factor = blurb ? 0.6 : section === "other" ? 0.75 : 1;
      const score = Math.round(BASE[m.validation as SkillMention["validation"]] * factor * 100) / 100;
      const list = per.get(m.competency_id) ?? [];
      list.push({ alias: m.alias, alias_kind: m.alias_kind, validation: m.validation as SkillMention["validation"], context_note: m.context_note, section, class: cls, score, excerpt: excerpt(line, m.start, m.end) });
      per.set(m.competency_id, list);
    }
    // Candidate terms for taxonomy growth: list items in requirement sections that matched nothing.
    if ((section === "required" || section === "preferred") && /[,/|;]/.test(line)) {
      // Any part overlapping an alias match (accepted OR rejected) is already accounted for.
      const spans = matches.map((m) => [m.start, m.end] as const);
      for (const seg of line.matchAll(/[^,/|;]+/g)) {
        for (const part of seg[0].split(/\b(?:and|or)\b/i)) {
          const at = seg.index! + seg[0].indexOf(part);
          if (spans.some(([s, e]) => s < at + part.length && e > at)) continue;
          const term = part.replace(/[()[\]{}:.'"]/g, " ").replace(/\s+/g, " ").trim();
          const words = term.toLowerCase().split(" ").filter((w) => !STOP.has(w));
          if (!words.length || words.length > 3 || term.length < 2 || term.length > 30 || !/^[A-Za-z]/.test(term) || PLACE.test(term)) continue;
          if (/^[A-Z]|[A-Z]{2}|\d|[+#.]/.test(term)) unmapped.add(words.join(" "));
        }
      }
    }
  }
  const skills: PostingSkill[] = [...per.entries()].map(([competency_id, ms]) => {
    const counted = ms.filter((m) => band(m.score) !== "low");
    const pool = counted.length ? counted : ms;
    const cls = pool.reduce<SkillClass>((b, m) => (RANK[m.class] > RANK[b] ? m.class : b), "mentioned");
    const score = Math.max(...ms.map((m) => m.score));
    const best = [...ms].sort((a, b) => RANK[b.class] - RANK[a.class] || b.score - a.score);
    return { competency_id, class: cls, score, confidence: band(score), counted: band(score) !== "low", mentions: best.slice(0, 2) };
  }).sort((a, b) => a.competency_id.localeCompare(b.competency_id));
  return { skills, rejected_mentions: rejected, unmapped_terms: [...unmapped].sort().slice(0, 15) };
}
