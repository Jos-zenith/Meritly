import { z } from "zod/v4";
import type { JdExtraction } from "@/lib/llm/prompts/extract-jd";

export const ROLES = ["data_analyst", "backend_dev", "ml_engineer", "frontend_fullstack"] as const;
export type Role = (typeof ROLES)[number];
export type RoleOrOther = Role | "other";

export const ROLE_LABELS: Record<RoleOrOther, string> = {
  data_analyst: "Data Analyst",
  backend_dev: "Backend Developer",
  ml_engineer: "AI/ML Engineer",
  frontend_fullstack: "Frontend / Full Stack Developer",
  other: "Other",
};

/** Source-independent posting contract (4.1). */
export const RawPosting = z.object({
  source: z.enum(["linkedin", "manual"]),
  source_job_id: z.string().min(1),
  url: z.string(),
  title: z.string().min(1),
  company: z.string(),
  location: z.string(),
  posted_at: z.string().optional(),
  retrieved_at: z.string().min(1),
  employment_type: z.string().optional(),
  seniority: z.string().optional(),
  description_text: z.string().min(1),
  role_hint: z.string().optional(),
  salary_text: z.string().optional(),
});
export type RawPosting = z.infer<typeof RawPosting>;

export interface MappedSkills {
  required: string[];
  preferred: string[];
  /** only mentioned in responsibilities */
  mentioned: string[];
  /** skills the JD discloses an assessment for */
  assessed: string[];
}

/** Committed record (jd_structured.jsonl): extracted fields only, no full JD text. */
export interface StructuredJD {
  id: string;
  source: "linkedin" | "manual";
  source_job_id: string;
  url: string;
  title: string;
  company: string;
  location: string;
  posted_at: string | null;
  retrieved_at: string;
  role: RoleOrOther;
  /** <= 200 chars, PII-scrubbed */
  excerpt: string;
  extraction: JdExtraction;
  extraction_method: "llm" | "rules";
  extraction_model: string | null;
  prompt_version: string;
  mapped: MappedSkills;
  unmapped_skills: string[];
  /** skills dropped because their evidence span was not found in the JD text */
  dropped_spans: number;
  status: "ok" | "needs_review";
}
