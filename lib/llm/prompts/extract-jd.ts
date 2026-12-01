import { z } from "zod/v4";
import { callStructured } from "../client";

export const EXTRACT_JD_VERSION = "extract-jd@1";

const Skill = z.object({ name: z.string(), evidence_span: z.string() });

export const JdExtraction = z.object({
  role_guess: z.enum(["data_analyst", "backend_dev", "ml_engineer", "frontend_fullstack", "other"]),
  experience_min_years: z.number().nullable(),
  experience_max_years: z.number().nullable(),
  required_skills: z.array(Skill),
  preferred_skills: z.array(Skill),
  tools: z.array(z.string()),
  responsibilities: z.array(z.string()),
  behavioural: z.array(z.string()),
  ai_requirements: z.array(z.string()),
  assessments_disclosed: z.array(z.string()),
  salary_text: z.string().nullable(),
  education_gates: z.array(z.string()),
});
export type JdExtraction = z.infer<typeof JdExtraction>;

export const EXTRACT_JD_SYSTEM = `You extract structured hiring requirements from one job description. Use only what the text states. If a field is absent, return null or []. Never infer salary, assessments, or skills that are not written.

Rules:
- required_skills: skills the text marks as required/must-have, or lists under requirements/qualifications.
- preferred_skills: skills marked preferred, good/nice to have, bonus, or plus.
- evidence_span: copy the shortest exact phrase from the job description (verbatim, max 80 characters) that states the skill. It must appear character-for-character in the text.
- name: the skill as a short canonical name (e.g. "SQL", "Power BI", "Python", "stakeholder communication").
- responsibilities: up to 6 short paraphrases (max 15 words each) of what the person will do day to day.
- assessments_disclosed: only assessments the text explicitly mentions (e.g. "SQL test", "case study round").
- experience_*: numbers of years only if stated; otherwise null.
- Do not include recruiter names, emails, phone numbers or profile links anywhere in the output.`;

export async function extractJdLLM(text: string, sessionId?: string | null, opts: { cache?: boolean } = {}) {
  return callStructured({
    callType: "jd_extraction",
    promptVersion: EXTRACT_JD_VERSION,
    system: EXTRACT_JD_SYSTEM,
    user: `JOB DESCRIPTION:\n<<<\n${text.slice(0, 12000)}\n>>>`,
    schema: JdExtraction,
    sessionId,
    cache: opts.cache,
  });
}
