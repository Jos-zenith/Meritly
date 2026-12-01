/**
 * Data contracts of the posting pipeline.
 *
 * SourcePosting  what a provider adapter hands over (may contain full text; never committed)
 * PostingRecord  what the pipeline produces (committed: excerpts only, every field traceable)
 */
import type { Pathway } from "@/lib/intel/competency/model";

export type SourceId = "linkedin_legacy" | "adzuna" | "manual";

/**
 * Licence tag on every record. The engine only DISPLAYS aggregates from tags in
 * DISPLAYABLE_LICENCES (lib/intel/market/demand.ts).
 */
export type LicenceTag = "unlicensed_scrape_legacy" | "adzuna_trial_evaluation" | "adzuna_personal_research" | "adzuna_licensed" | "user_supplied" | "test_fixture";

export interface SourcePosting {
  source: SourceId;
  source_record_id: string;
  batch_id: string;
  licence: LicenceTag;
  url: string | null;
  title: string;
  company: string;
  location_text: string;
  /** provider's location hierarchy, e.g. Adzuna ["India", "Karnataka", "Bangalore"] */
  location_area?: string[];
  posted_at_raw: string | null;
  retrieved_at: string;
  description: string;
  /** "snippet" when the provider truncates descriptions (Adzuna: 500 characters) */
  text_completeness: "full" | "snippet";
  salary?: { min?: number; max?: number; predicted?: boolean; text?: string; currency?: string };
  contract_time?: string;
  contract_type?: string;
  /** search query that found it (provenance only; never used as classification evidence above "low") */
  query?: string;
  query_family_hint?: string;
  raw_sha256: string;
}

export type ExperienceClass = "internship" | "fresher" | "0_2" | "2_5" | "senior" | "unknown";
export type Confidence = "high" | "medium" | "low";
export type SkillClass = "required" | "preferred" | "mentioned";
export type Section = "required" | "preferred" | "responsibilities" | "other";

export interface SkillMention {
  alias: string;
  alias_kind: string;
  validation: "unambiguous" | "pattern" | "context_validated";
  context_note: string | null;
  section: Section;
  class: SkillClass;
  score: number;
  excerpt: string;
}

export interface PostingSkill {
  competency_id: string;
  class: SkillClass;
  score: number;
  confidence: Confidence;
  /** counted in aggregates only when confidence >= medium */
  counted: boolean;
  mentions: SkillMention[];
}

export interface FamilyAssignment {
  family: Pathway;
  role: "primary" | "secondary";
  confidence: Confidence;
  method: "title_rule" | "title_rule_multi" | "description_competencies" | "query_hint";
  evidence: string;
}

export interface PostingRecord {
  id: string;
  source: SourceId;
  source_record_id: string;
  batch_ids: string[];
  licence: LicenceTag;
  raw_sha256: string;
  url: string | null;
  title: string;
  company: string;
  company_norm: string;
  location: { text: string; city: string | null; state: string | null; country: string | null; remote: boolean };
  posted_at: string | null;
  retrieved_at: string;
  contract: { time: string | null; type: string | null };
  salary: { min: number | null; max: number | null; currency: string | null; period: "year" | "month" | null; kind: "advertised" | "predicted" | "none"; text: string | null };
  text: { completeness: "full" | "snippet"; chars: number; excerpt: string };
  status: "valid" | "rejected" | "duplicate";
  rejection_reason: string | null;
  duplicate_of: string | null;
  duplicate_reason: string | null;
  quality_flags: string[];
  families: FamilyAssignment[];
  reference_matches: { esco: { uri: string; label: string; code: string | null; version: string; match: "exact" | "contained" } | null; nco2015: { code: string; title: string; match: "exact" | "contained" } | null };
  experience: { class: ExperienceClass; min_years: number | null; max_years: number | null; method: "explicit_years" | "explicit_phrase" | "title_rule" | "contract" | "none"; confidence: Confidence; evidence: string | null; notes: string[] };
  skills: PostingSkill[];
  rejected_mentions: { competency_id: string; alias: string; validation: string; excerpt: string }[];
  unmapped_terms: string[];
  versions: Record<string, string>;
}
