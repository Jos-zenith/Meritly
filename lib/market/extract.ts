/**
 * Extraction orchestration: LLM when available (FAST tier), rule-based otherwise.
 * Server check: every evidence_span must be a substring of the JD text; skills
 * whose span fails are dropped. Strings are PII-scrubbed before they are stored.
 */
import type { Taxonomy } from "@/lib/engine/graph";
import { MODELS, llmEnabled } from "@/lib/llm/config";
import { LlmUnavailable } from "@/lib/llm/client";
import { EXTRACT_JD_VERSION, extractJdLLM, JdExtraction } from "@/lib/llm/prompts/extract-jd";
import { normText } from "@/lib/llm/guards";
import { ruleExtract } from "./rule-extract";
import { scrubPII } from "./scrub";
import { buildIndex, mapSkills } from "./taxonomy-map";
import type { MappedSkills } from "./types";

export const RULES_VERSION = "rules@1";

export interface ExtractOutcome {
  extraction: JdExtraction;
  method: "llm" | "rules";
  model: string | null;
  prompt_version: string;
  mapped: MappedSkills;
  unmapped_skills: string[];
  dropped_spans: number;
  status: "ok" | "needs_review";
  note: string | null;
}

export function spanGuard(ex: JdExtraction, text: string): { ex: JdExtraction; dropped: number } {
  const T = normText(text);
  const ok = (s: { evidence_span: string }) => normText(s.evidence_span).length >= 2 && T.includes(normText(s.evidence_span));
  const req = ex.required_skills.filter(ok), pref = ex.preferred_skills.filter(ok);
  return { ex: { ...ex, required_skills: req, preferred_skills: pref }, dropped: ex.required_skills.length - req.length + ex.preferred_skills.length - pref.length };
}

function scrubExtraction(ex: JdExtraction): JdExtraction {
  const s = (x: string) => scrubPII(x);
  return {
    ...ex,
    required_skills: ex.required_skills.map((k) => ({ name: s(k.name), evidence_span: s(k.evidence_span).slice(0, 80) })),
    preferred_skills: ex.preferred_skills.map((k) => ({ name: s(k.name), evidence_span: s(k.evidence_span).slice(0, 80) })),
    tools: ex.tools.map(s),
    responsibilities: ex.responsibilities.map(s).map((r) => r.slice(0, 140)).slice(0, 6),
    behavioural: ex.behavioural.map(s),
    ai_requirements: ex.ai_requirements.map(s),
    assessments_disclosed: ex.assessments_disclosed.map(s),
    salary_text: ex.salary_text ? s(ex.salary_text).slice(0, 100) : null,
    education_gates: ex.education_gates.map(s),
  };
}

export function mapExtraction(ex: JdExtraction, tax: Taxonomy): { mapped: MappedSkills; unmapped: string[] } {
  const idx = buildIndex(tax);
  const req = mapSkills(ex.required_skills.map((k) => k.name), idx);
  const pref = mapSkills(ex.preferred_skills.map((k) => k.name), idx);
  const resp = mapSkills([...ex.tools, ...ex.responsibilities, ...ex.ai_requirements], idx);
  const assessed = mapSkills(ex.assessments_disclosed, idx).mapped;
  const required = req.mapped;
  const preferred = pref.mapped.filter((x) => !required.includes(x));
  const mentioned = resp.mapped.filter((x) => !required.includes(x) && !preferred.includes(x));
  return { mapped: { required, preferred, mentioned, assessed }, unmapped: [...new Set([...req.unmapped, ...pref.unmapped])].slice(0, 20) };
}

export async function extractJD(text: string, tax: Taxonomy, opts: { preferLLM?: boolean; sessionId?: string | null } = {}): Promise<ExtractOutcome> {
  let ex: JdExtraction | null = null;
  let method: "llm" | "rules" = "rules";
  let model: string | null = null;
  let version = RULES_VERSION;
  let note: string | null = null;
  let status: "ok" | "needs_review" = "ok";

  if (opts.preferLLM !== false && llmEnabled()) {
    try {
      const r = await extractJdLLM(text, opts.sessionId);
      ex = r.data;
      method = "llm";
      model = r.meta.model;
      version = EXTRACT_JD_VERSION;
    } catch (e) {
      // Schema failed twice -> needs_review; provider down -> rules fallback, labelled.
      if (e instanceof LlmUnavailable && e.reason === "invalid_output") status = "needs_review";
      note = e instanceof LlmUnavailable ? e.message : "LLM extraction failed";
    }
  }
  if (!ex) {
    ex = ruleExtract(text, tax);
    if (llmEnabled() && note) note = `Rule-based fallback: ${note}`;
  }
  const g = spanGuard(ex, text);
  const clean = scrubExtraction(g.ex);
  const { mapped, unmapped } = mapExtraction(clean, tax);
  return { extraction: clean, method, model: model ?? (method === "llm" ? MODELS.fast : null), prompt_version: version, mapped, unmapped_skills: unmapped, dropped_spans: g.dropped, status, note };
}
