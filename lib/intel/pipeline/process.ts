/**
 * Pipeline: SourcePosting[] -> PostingRecord[] (+ stage counts for the quality report).
 *
 *   validate & clean -> dedupe -> experience -> skills (extract, normalise, map, confidence)
 *   -> occupation families -> reference matches (ESCO, NCO 2015)
 *
 * Pure and deterministic: same inputs + same `asOf` + same versions => identical output.
 * No clock, no network, no randomness.
 */
import type { CompetencyModel } from "@/lib/intel/competency/model";
import { AliasMatcher } from "@/lib/intel/competency/matcher";
import { VERSIONS } from "@/lib/intel/versions";
import { classifyFamilies, distinctiveCompetencies, referenceMatches, ReferenceIndex } from "./classify";
import { dedupe } from "./dedupe";
import { classifyExperience } from "./experience";
import { extractSkills } from "./skills";
import type { PostingRecord, SourcePosting } from "./types";
import { validateAndClean } from "./validate";

export interface ProcessStats {
  input: number;
  rejected: number;
  merged_reobservations: number;
  duplicates: number;
  valid: number;
}

export function processPostings(input: SourcePosting[], ctx: { model: CompetencyModel; ref: ReferenceIndex; asOf: string }): { records: PostingRecord[]; stats: ProcessStats } {
  const matcher = new AliasMatcher(ctx.model);
  const distinctive = distinctiveCompetencies(ctx.model);
  const versions = { ...VERSIONS, competency_model: ctx.model.version };
  const cleaned = input.map((s) => validateAndClean(s, ctx.asOf));
  const { canonical, duplicates, merged } = dedupe(cleaned);
  const dupOf = new Map(duplicates.map((d) => [d.item.base.id, d]));

  const records: PostingRecord[] = [...canonical, ...duplicates.map((d) => d.item)].map(({ base, text }) => {
    const empty = { families: [], reference_matches: { esco: null, nco2015: null }, experience: { class: "unknown" as const, min_years: null, max_years: null, method: "none" as const, confidence: "low" as const, evidence: null, notes: [] }, skills: [], rejected_mentions: [], unmapped_terms: [] };
    if (base.status === "rejected") return { ...base, duplicate_of: null, duplicate_reason: null, ...empty, versions };
    const sk = extractSkills(text, matcher);
    const d = dupOf.get(base.id);
    return {
      ...base,
      status: d ? ("duplicate" as const) : base.status,
      duplicate_of: d?.of ?? null,
      duplicate_reason: d?.reason ?? null,
      families: classifyFamilies(base.title, sk.skills, distinctive),
      reference_matches: referenceMatches(base.title, ctx.ref),
      experience: classifyExperience(base.title, text, base.contract),
      ...sk,
      versions,
    };
  }).sort((a, b) => a.id.localeCompare(b.id));

  return {
    records,
    stats: { input: input.length, rejected: records.filter((r) => r.status === "rejected").length, merged_reobservations: merged, duplicates: duplicates.length, valid: records.filter((r) => r.status === "valid").length },
  };
}
