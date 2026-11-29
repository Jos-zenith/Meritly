/**
 * Map free-text skill strings to canonical taxonomy skills (4.3):
 * 1. exact alias match, 2. normalised fuzzy match (alias tokens contained, or edit distance 1).
 * Anything else is returned as unmapped for human review; no canonical skill is ever invented.
 */
import type { Taxonomy } from "@/lib/engine/graph";

export const normSkill = (s: string) =>
  s.toLowerCase().replace(/[()\[\]{}"'`:;!?]/g, " ").replace(/[–—-]/g, " ").replace(/\s+/g, " ").trim();

function lev1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export interface SkillIndex {
  exact: Map<string, string>;
  aliases: { alias: string; tokens: string[]; skill: string }[];
}

export function buildIndex(tax: Taxonomy): SkillIndex {
  const exact = new Map<string, string>();
  const aliases: SkillIndex["aliases"] = [];
  for (const s of tax.skills) {
    for (const a of [s.label, ...s.aliases]) {
      const n = normSkill(a);
      if (!exact.has(n)) exact.set(n, s.id);
      aliases.push({ alias: n, tokens: n.split(" "), skill: s.id });
    }
  }
  // Longer aliases first so "power bi" wins over "bi", "advanced sql" over "sql".
  aliases.sort((x, y) => y.alias.length - x.alias.length);
  return { exact, aliases };
}

export function mapSkill(raw: string, idx: SkillIndex): string | null {
  const n = normSkill(raw);
  if (!n) return null;
  const hit = idx.exact.get(n);
  if (hit) return hit;
  const toks = n.split(/[\s,/&+]+/).filter(Boolean);
  for (const a of idx.aliases) {
    if (a.alias.length <= 2) continue; // too ambiguous for containment (r, go, js...)
    if (a.tokens.length === 1 ? toks.includes(a.alias) : ` ${toks.join(" ")} `.includes(` ${a.alias} `)) return a.skill;
  }
  for (const a of idx.aliases) if (a.alias.length >= 5 && lev1(n, a.alias)) return a.skill;
  // Short aliases only as an exact token (e.g. "R", "JS").
  for (const a of idx.aliases) if (a.alias.length <= 2 && toks.length <= 2 && toks.includes(a.alias)) return a.skill;
  return null;
}

export function mapSkills(raws: string[], idx: SkillIndex): { mapped: string[]; unmapped: string[] } {
  const mapped = new Set<string>();
  const unmapped: string[] = [];
  for (const r of raws) {
    const m = mapSkill(r, idx);
    if (m) mapped.add(m);
    else if (r.trim()) unmapped.push(r.trim());
  }
  return { mapped: [...mapped], unmapped };
}
