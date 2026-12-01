/**
 * Alias resolution: finds competency mentions in text and validates ambiguous ones.
 *
 * Normalisation handled by the regex built for each alias:
 *   - case-insensitive, except aliases of 1-2 letters (R, Go, JS, ML), which must
 *     contain an upper-case letter in the text ("go" the verb never matches)
 *   - spaces and hyphens interchangeable ("cross validation" = "cross-validation")
 *   - British/US spelling (-ise/-ize, -isation/-ization, modelling/modeling, visualis/visualiz)
 *   - token boundaries, so "java" never matches inside "javascript"
 *
 * Ambiguous aliases (flagged in the model) are accepted only when the sentence
 * holds one of the context terms and no reject pattern overlaps the match.
 * A longer literal alias of another competency that covers a match wins
 * ("snowflake schema" is data modelling, not the Snowflake warehouse).
 */
import type { Alias, CompetencyModel } from "./model";

export type Validation = "unambiguous" | "pattern" | "context_validated" | "rejected_context" | "unresolved_ambiguous";

export interface AliasMatch {
  competency_id: string;
  alias: string;
  alias_kind: Alias["kind"];
  start: number;
  end: number;
  text: string;
  validation: Validation;
  /** context term that validated an ambiguous alias, or the reject pattern that rejected it */
  context_note: string | null;
}

interface Compiled {
  competency_id: string;
  alias: Alias;
  re: RegExp;
  needsUpper: boolean;
  literal: boolean;
  require: RegExp[];
  reject: RegExp[];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Regex source for a literal alias, tolerant to spacing, hyphenation and British/US spelling. */
export function aliasSource(text: string): string {
  const t = text.toLowerCase().trim();
  let src = esc(t)
    .replace(/-|\s+/g, "[\\s-]+")
    .replace(/i(s|z)(?=(e|ed|es|ing|ation|ations|er|ers)\b)/g, "i[sz]")
    .replace(/model(l)?ing/g, "modell?ing")
    .replace(/visuali(s|z)/g, "visuali[sz]");
  // "node.js" / "node js" / "nodejs", "next.js"
  src = src.replace(/\\\.js$/, "(?:\\.|\\s)?js");
  // Unicode-aware boundaries: "R" must not match inside "République".
  return `(?<![\\p{L}\\p{N}])${src}(?![\\p{L}\\p{N}])`;
}

function compile(model: CompetencyModel): Compiled[] {
  const out: Compiled[] = [];
  for (const c of model.competencies) {
    if (c.status !== "active") continue;
    for (const a of c.aliases) {
      const literal = a.kind !== "pattern";
      const src = literal ? aliasSource(a.text) : a.pattern!;
      out.push({
        competency_id: c.id,
        alias: a,
        re: new RegExp(src, literal ? "giu" : "gi"),
        needsUpper: literal && a.text.replace(/[^a-z]/gi, "").length <= 2,
        literal,
        require: (a.context?.require_any ?? []).map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(w)}`, "iu")),
        reject: (a.context?.reject ?? []).map((r) => new RegExp(r, "gi")),
      });
    }
  }
  return out;
}

/** Sentence containing [start, end): split on newlines, ';' and '. ' (not decimals or "node.js"). */
export function sentenceAt(text: string, start: number, end: number): { s: number; e: number } {
  let s = start;
  while (s > 0) {
    const ch = text[s - 1];
    if (ch === "\n" || ch === ";" || (ch === "." && /\s/.test(text[s] ?? ""))) break;
    s--;
  }
  let e = end;
  while (e < text.length) {
    const ch = text[e];
    if (ch === "\n" || ch === ";" || (ch === "." && /\s|$/.test(text[e + 1] ?? ""))) break;
    e++;
  }
  return { s, e };
}

export class AliasMatcher {
  private compiled: Compiled[];
  constructor(model: CompetencyModel) {
    this.compiled = compile(model);
  }

  /** All accepted and rejected matches in `text`, in text order. */
  match(text: string): AliasMatch[] {
    const raw: (AliasMatch & { literal: boolean })[] = [];
    for (const c of this.compiled) {
      c.re.lastIndex = 0;
      for (const m of text.matchAll(c.re)) {
        const start = m.index!, end = start + m[0].length;
        if (c.needsUpper && !/[A-Z]/.test(m[0])) continue;
        let validation: Validation = c.literal ? "unambiguous" : "pattern";
        let note: string | null = null;
        if (c.alias.ambiguous) {
          const { s, e } = sentenceAt(text, start, end);
          const sentence = text.slice(s, e);
          const rej = c.reject.find((r) => {
            r.lastIndex = 0;
            for (const x of sentence.matchAll(r)) {
              const xs = s + x.index!, xe = xs + x[0].length;
              if (xs < end && xe > start) return true;
            }
            return false;
          });
          if (rej) { validation = "rejected_context"; note = rej.source; }
          else if (!c.require.length) validation = "context_validated";
          else {
            const without = sentence.slice(0, start - s) + " ".repeat(end - start) + sentence.slice(end - s);
            const hit = c.require.find((r) => r.test(without));
            validation = hit ? "context_validated" : "unresolved_ambiguous";
            note = hit ? hit.source.replace("(?<![\\p{L}\\p{N}])", "") : null;
          }
        }
        raw.push({ competency_id: c.competency_id, alias: c.alias.text, alias_kind: c.alias.kind, start, end, text: m[0], validation, context_note: note, literal: c.literal });
      }
    }
    // A literal alias match fully inside a longer literal match of ANOTHER competency is dropped.
    const accepted = raw.filter((r) => r.validation !== "rejected_context" && r.validation !== "unresolved_ambiguous");
    const kept = raw.filter((r) => {
      if (!r.literal) return true;
      return !accepted.some((o) => o !== r && o.literal && o.competency_id !== r.competency_id && o.start <= r.start && o.end >= r.end && o.end - o.start > r.end - r.start);
    });
    return kept.sort((a, b) => a.start - b.start || b.end - a.end).map(({ literal: _l, ...m }) => m);
  }
}

export const isAccepted = (m: AliasMatch) => m.validation === "unambiguous" || m.validation === "pattern" || m.validation === "context_validated";
