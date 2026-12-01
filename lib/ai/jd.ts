/**
 * JD interpretation v2 (jd-interpret@1).
 *
 * Deterministic first (Persona 02, unchanged): canonical alias matcher + section-aware
 * required/preferred classification + experience classifier. The model adds what rules cannot read
 * reliably: qualifications, eligibility restrictions, responsibilities, ambiguities, and mapping
 * SUGGESTIONS for requirement phrases the matcher did not resolve.
 *
 * Trust rules (enforced here, unit-tested):
 *  - every extracted item carries a verbatim span from the JD; items whose span is not in the text
 *    are dropped and counted
 *  - a mapping is "confirmed" only when Persona 02's matcher resolves the span to that canonical id;
 *    a model-only suggestion is "suggested" (needs review); anything else stays "unresolved" with the
 *    original phrase. Suggestions are restricted to canonical ids; the taxonomy is never modified.
 *  - a skill that appears only outside requirement sections cannot be "required" ("mentioned")
 *  - experience numbers come from the deterministic classifier; years are never equated with skill
 *  - fresher suitability and contradictions are decided by rules from the extracted facts
 */
import "server-only";
import { z } from "zod/v4";
import modelJson from "@/data/competency/model.json";
import { AliasMatcher, isAccepted } from "@/lib/intel/competency/matcher";
import { parseModel } from "@/lib/intel/competency/model";
import { extractSkills, sectionLines } from "@/lib/intel/pipeline/skills";
import { classifyExperience } from "@/lib/intel/pipeline/experience";
import { scrubPII } from "@/lib/market/scrub";
import { callStructured, LlmUnavailable, type CallMeta } from "@/lib/llm/client";
import { llmEnabled } from "@/lib/llm/config";
import { normText } from "@/lib/llm/guards";
import { fence, inputRef, screen, UNTRUSTED_NOTICE } from "./untrusted";

export const JD_INTERPRET_VERSION = "jd-interpret@1";
export const JD_SCHEMA_VERSION = "JdInterpretation@1";

const MODEL = parseModel(modelJson);
const MATCHER = new AliasMatcher(MODEL);
export const CANONICAL_IDS = MODEL.competencies.flatMap((c) => [c.id, ...(c.sub_competencies ?? []).map((s) => s.id)]);
const ID_SET = new Set(CANONICAL_IDS);

const Span = z.string();
export const JdModelOutput = z.object({
  title: z.string().nullable(),
  role_family: z.enum(["data_analyst", "backend_dev", "ml_engineer", "frontend_fullstack", "other", "unclear"]),
  seniority: z.enum(["internship", "entry", "mid", "senior", "unclear"]),
  requirements: z.array(z.object({
    span: Span,
    phrase: z.string(),
    category: z.enum(["technical_skill", "tool_or_platform", "domain_knowledge", "soft_skill"]),
    requirement: z.enum(["required", "preferred", "mentioned"]),
    suggested_competency: z.string(),
    mapping_confidence: z.enum(["high", "medium", "low"]),
  })),
  qualifications: z.array(z.object({ span: Span, kind: z.enum(["degree", "certification", "other"]), requirement: z.enum(["required", "preferred"]) })),
  eligibility_restrictions: z.array(z.object({ span: Span, kind: z.enum(["graduation_year", "degree_branch", "location", "work_authorisation", "notice_period", "academic_score", "other"]) })),
  responsibilities: z.array(z.object({ span: Span })),
  employment: z.object({ location_span: z.string().nullable(), type_span: z.string().nullable() }),
  ambiguities: z.array(z.object({ spans: z.array(Span), issue: z.string() })),
});
type ModelOut = z.infer<typeof JdModelOutput>;

export type MappingStatus = "confirmed" | "suggested" | "unresolved" | "conflict";
export interface Requirement {
  phrase: string;
  span: string;
  category: ModelOut["requirements"][number]["category"] | "rules_only";
  requirement: "required" | "preferred" | "mentioned";
  competency_id: string | null;
  mapping_status: MappingStatus;
  confidence: "high" | "medium" | "low";
  source: "rules" | "rules+ai" | "ai";
  notes: string[];
}

export interface JdInterpretation {
  schema_version: string;
  source_id: string | null;
  method: "rules" | "rules+ai";
  provenance: { prompt_version: string | null; provider: string | null; model: string | null; rules: string; input_ref: string; meta: Pick<CallMeta, "latency_ms" | "input_tokens" | "output_tokens" | "cost_usd"> | null };
  status: "ok" | "partial" | "needs_review";
  title: string | null;
  role_family: string;
  seniority: string;
  experience: { class: string; min_years: number | null; max_years: number | null; evidence: string | null; confidence: string };
  fresher_suitability: { verdict: "suitable" | "unsuitable" | "unclear"; reasons: string[] };
  requirements: Requirement[];
  qualifications: { span: string; kind: string; requirement: string }[];
  eligibility_restrictions: { span: string; kind: string }[];
  responsibilities: string[];
  employment: { location: string | null; type: string | null };
  ambiguities: { spans: string[]; issue: string; source: "rules" | "ai" }[];
  dropped: { unverifiable_spans: number; invalid_ids: number };
  injection_flagged: boolean;
  note: string | null;
}

const inText = (span: string, text: string) => normText(span).length >= 2 && normText(text).includes(normText(span));

/** Section of the JD a span sits in (Persona 02's section splitter). */
function sectionOf(span: string, text: string): string {
  const n = normText(span);
  return sectionLines(text).find((l) => normText(l.line).includes(n))?.section ?? "other";
}

const SYSTEM = `You read ONE job description and return structured, traceable information. Use only what the text states.

Rules:
- Every span must be copied character for character from the job description (max 100 characters).
- requirements: each skill, tool, platform or domain the text asks for. requirement = required (must-have, requirements/qualifications lists), preferred (nice to have, bonus, plus), or mentioned (appears in passing, e.g. in a company description or a responsibility, without being asked of the candidate). Do not upgrade a mention to a requirement.
- suggested_competency: the single best id from the CANONICAL COMPETENCY IDS list, or "none" if no id clearly fits. Never invent ids. Use mapping_confidence "low" when unsure.
- Years of experience are not skills; do not turn them into requirements.
- eligibility_restrictions: explicit gates only (graduation year, degree branch, location, work authorisation, notice period, academic score).
- ambiguities: requirements that contradict each other or are unclear (e.g. "freshers welcome" with "3+ years required").
- Never include names, emails, phone numbers or links.

${UNTRUSTED_NOTICE}`;

function validateModel(d: ModelOut, text: string): string | null {
  // Individual bad spans and non-canonical ids are dropped and counted at merge time; only an output
  // that is mostly unverifiable is sent back for one retry.
  const bad = d.requirements.filter((r) => !inText(r.span, text)).length + d.qualifications.filter((q) => !inText(q.span, text)).length;
  const items = d.requirements.length + d.qualifications.length;
  if (items >= 4 && bad > items / 2) return "most spans are not verbatim; copy spans exactly from the job description";
  return null;
}

/** Deterministic fresher suitability from extracted facts. */
export function fresherSuitability(exp: JdInterpretation["experience"], restrictions: { kind: string }[], text: string): JdInterpretation["fresher_suitability"] {
  const reasons: string[] = [];
  if (exp.class === "internship" || exp.class === "fresher") { reasons.push(`Experience classified as ${exp.class}${exp.evidence ? ` ("${exp.evidence}")` : ""}.`); return { verdict: "suitable", reasons }; }
  if (exp.min_years !== null && exp.min_years >= 2) { reasons.push(`Asks for at least ${exp.min_years} years ("${exp.evidence}").`); return { verdict: "unsuitable", reasons }; }
  if (exp.min_years !== null && exp.min_years <= 1) { reasons.push(`Asks for ${exp.min_years}${exp.max_years !== null ? `-${exp.max_years}` : "+"} years.`); return { verdict: "suitable", reasons }; }
  if (exp.class === "senior") { reasons.push("Senior title or wording."); return { verdict: "unsuitable", reasons }; }
  if (/\b(final[\s-]year|freshers?|recent graduates?|entry[\s-]level)\b/i.test(text)) { reasons.push("Mentions freshers / final-year / entry level, without a years requirement."); return { verdict: "suitable", reasons }; }
  if (restrictions.some((r) => r.kind === "graduation_year")) reasons.push("Has a graduation-year gate; check whether your batch qualifies.");
  reasons.push("No explicit experience requirement.");
  return { verdict: "unclear", reasons };
}

/** Rule-detected contradictions (independent of the model). */
export function ruleAmbiguities(exp: JdInterpretation["experience"], reqs: Requirement[], text: string): JdInterpretation["ambiguities"] {
  const out: JdInterpretation["ambiguities"] = [];
  const fresherPhrase = text.match(/\b(freshers? (?:can apply|welcome|are welcome)|entry[\s-]level|no (?:prior )?experience (?:is )?(?:required|needed))\b/i);
  if (fresherPhrase && exp.min_years !== null && exp.min_years >= 2) out.push({ spans: [fresherPhrase[0], exp.evidence ?? ""].filter(Boolean), issue: `Says "${fresherPhrase[0]}" but also asks for ${exp.min_years}+ years.`, source: "rules" });
  const both = reqs.filter((r) => r.competency_id && r.requirement === "required").map((r) => r.competency_id!).filter((id) => reqs.some((x) => x.competency_id === id && x.requirement === "preferred"));
  for (const id of [...new Set(both)]) out.push({ spans: reqs.filter((r) => r.competency_id === id).map((r) => r.span).slice(0, 2), issue: `${id} is listed as both required and preferred.`, source: "rules" });
  return out;
}

/** The exact prompt sent for a JD (also used by the evaluation suite for cost estimates). */
export function buildJdPrompt(text: string) {
  return { system: SYSTEM, user: `CANONICAL COMPETENCY IDS:\n${CANONICAL_IDS.join(", ")}\n\nJOB DESCRIPTION:\n${fence("job_description", text.slice(0, 15000))}` };
}

export async function interpretJd(rawText: string, opts: { sourceId?: string | null; sessionId?: string | null; title?: string } = {}): Promise<JdInterpretation> {
  const text = rawText.slice(0, 15000);
  const rules = extractSkills(text, MATCHER);
  const titleGuess = opts.title ?? text.split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 120) ?? "";
  const expRaw = classifyExperience(titleGuess, text);
  const experience = { class: expRaw.class, min_years: expRaw.min_years, max_years: expRaw.max_years, evidence: expRaw.evidence ? scrubPII(expRaw.evidence) : null, confidence: expRaw.confidence };
  const injection = screen(text);

  // Deterministic requirements (always present).
  const requirements: Requirement[] = rules.skills.map((s) => ({
    phrase: s.mentions[0]?.alias ?? s.competency_id, span: s.mentions[0]?.excerpt ?? "", category: "rules_only", requirement: s.class, competency_id: s.competency_id,
    mapping_status: "confirmed", confidence: s.confidence, source: "rules", notes: s.counted ? [] : ["low-confidence match: not counted in market aggregates"],
  }));
  let out: ModelOut | null = null;
  let meta: CallMeta | null = null;
  let note: string | null = null;
  let dropped = { unverifiable_spans: 0, invalid_ids: 0 };
  let status: JdInterpretation["status"] = "ok";
  const { user } = buildJdPrompt(text);

  if (llmEnabled()) {
    try {
      const r = await callStructured({ callType: "jd_interpretation", promptVersion: JD_INTERPRET_VERSION, system: SYSTEM, user, schema: JdModelOutput, sessionId: opts.sessionId, validate: (d) => validateModel(d, text) });
      out = r.data;
      meta = r.meta;
    } catch (e) {
      if (!(e instanceof LlmUnavailable)) throw e;
      note = `AI interpretation unavailable (${e.reason}); showing the rule-based reading only.`;
      status = "partial";
    }
  } else {
    note = "AI is off on this deployment; showing the rule-based reading only.";
    status = "partial";
  }

  if (out) {
    for (const r of out.requirements) {
      if (!inText(r.span, text)) { dropped.unverifiable_spans++; continue; }
      const notes: string[] = [];
      const accepted = MATCHER.match(r.span).filter(isAccepted).map((m) => m.competency_id);
      const suggestion = r.suggested_competency !== "none" && ID_SET.has(r.suggested_competency) ? r.suggested_competency : null;
      if (r.suggested_competency !== "none" && !suggestion) dropped.invalid_ids++;
      let competency_id: string | null = null, mapping_status: MappingStatus = "unresolved", confidence: Requirement["confidence"] = "low";
      if (accepted.length) {
        competency_id = suggestion && accepted.includes(suggestion) ? suggestion : accepted[0];
        mapping_status = suggestion && !accepted.includes(suggestion) ? "conflict" : "confirmed";
        confidence = mapping_status === "confirmed" ? "high" : "medium";
        if (mapping_status === "conflict") notes.push(`Model suggested ${suggestion}; the canonical matcher resolved ${competency_id}. Kept the matcher's id; review.`);
      } else if (suggestion && r.mapping_confidence === "high") {
        competency_id = suggestion; mapping_status = "suggested"; confidence = "medium";
        notes.push("Model-only mapping suggestion: needs review before it counts.");
      } else {
        notes.push(suggestion ? `Low-confidence suggestion ${suggestion} not applied.` : "No canonical competency fits; phrase kept as unresolved.");
      }
      // A requirement found only outside requirement sections cannot be "required".
      let requirement = r.requirement;
      const sec = sectionOf(r.span, text);
      if (requirement !== "mentioned" && (sec === "other" || sec === "responsibilities") && !/\b(must|required|need|should have|proficien|experience (in|with))\b/i.test(r.span)) {
        notes.push(`Appears in the ${sec === "other" ? "description" : "responsibilities"} section, not as a stated requirement: treated as mentioned.`);
        requirement = "mentioned";
      }
      const existing = requirements.find((q) => q.competency_id && q.competency_id === competency_id && mapping_status !== "unresolved");
      if (existing && existing.source === "rules") {
        existing.source = "rules+ai";
        existing.category = r.category;
        if (mapping_status === "conflict") existing.notes.push(...notes);
        continue;
      }
      requirements.push({ phrase: scrubPII(r.phrase).slice(0, 80), span: scrubPII(r.span).slice(0, 120), category: r.category, requirement, competency_id, mapping_status, confidence, source: "ai", notes });
    }
  }
  const quals = (out?.qualifications ?? []).filter((q) => inText(q.span, text)).map((q) => ({ ...q, span: scrubPII(q.span) }));
  const restrictions = (out?.eligibility_restrictions ?? []).filter((q) => inText(q.span, text)).map((q) => ({ ...q, span: scrubPII(q.span) }));
  const responsibilities = (out?.responsibilities ?? []).filter((q) => inText(q.span, text)).map((q) => scrubPII(q.span).slice(0, 140)).slice(0, 8);
  const ambiguities = [...ruleAmbiguities(experience, requirements, text), ...(out?.ambiguities ?? []).filter((a) => a.spans.every((s) => inText(s, text))).map((a) => ({ spans: a.spans.map(scrubPII), issue: a.issue.slice(0, 200), source: "ai" as const }))];
  if (out) dropped.unverifiable_spans += (out.qualifications.length - quals.length) + (out.eligibility_restrictions.length - restrictions.length) + (out.responsibilities.length - (out.responsibilities.filter((q) => inText(q.span, text)).length));
  if (injection.flagged) { status = "needs_review"; note = [note, "The text contains instruction-like content aimed at an AI; treat this interpretation with care."].filter(Boolean).join(" "); }
  if (requirements.some((r) => r.mapping_status === "conflict" || r.mapping_status === "suggested") && status === "ok") status = "needs_review";

  return {
    schema_version: JD_SCHEMA_VERSION, source_id: opts.sourceId ?? null, method: out ? "rules+ai" : "rules",
    provenance: { prompt_version: out ? JD_INTERPRET_VERSION : null, provider: meta?.provider ?? null, model: meta?.model ?? null, rules: `${MODEL.version} matcher + Persona 02 section/experience rules`, input_ref: inputRef(JD_INTERPRET_VERSION, text), meta: meta ? { latency_ms: meta.latency_ms, input_tokens: meta.input_tokens, output_tokens: meta.output_tokens, cost_usd: meta.cost_usd } : null },
    status, title: out?.title ? scrubPII(out.title) : titleGuess || null, role_family: out?.role_family ?? "unclear", seniority: out?.seniority ?? (experience.class === "senior" ? "senior" : experience.class === "internship" ? "internship" : "unclear"),
    experience, fresher_suitability: fresherSuitability(experience, restrictions, text), requirements, qualifications: quals, eligibility_restrictions: restrictions, responsibilities,
    employment: { location: out?.employment.location_span && inText(out.employment.location_span, text) ? scrubPII(out.employment.location_span) : null, type: out?.employment.type_span && inText(out.employment.type_span, text) ? out.employment.type_span : null },
    ambiguities, dropped, injection_flagged: injection.flagged, note,
  };
}
