/**
 * Meritly's canonical competency model (data/competency/model.json).
 * Meritly owns these IDs. External taxonomies are mapped onto them in
 * data/competency/mappings.json and never change this structure.
 *
 * data/taxonomy/skills.json (read by the gap engine, roadmap and legacy
 * extractor) is GENERATED from this model by toLegacyTaxonomy(); a test fails
 * if the two drift.
 */
import { z } from "zod/v4";
import type { Taxonomy } from "@/lib/engine/graph";

export const PATHWAYS = ["data_analyst", "backend_dev", "ml_engineer", "frontend_fullstack"] as const;
export type Pathway = (typeof PATHWAYS)[number];

const Alias = z.object({
  text: z.string().min(1),
  kind: z.enum(["synonym", "abbreviation", "spelling", "technology", "pattern"]),
  /** regex source, only for kind = pattern */
  pattern: z.string().optional(),
  /** an ambiguous alias counts only when its sentence passes the context rule */
  ambiguous: z.boolean().optional(),
  context: z.object({ require_any: z.array(z.string()), reject: z.array(z.string()) }).optional(),
});
export type Alias = z.infer<typeof Alias>;

const Competency = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)?$/),
  label: z.string().min(1),
  description: z.string().min(10),
  domain: z.string(),
  parent: z.string().nullable(),
  aliases: z.array(Alias),
  related_technologies: z.array(z.string()),
  prerequisites: z.array(z.string()),
  pathways: z.record(z.string(), z.enum(["core", "supporting"])),
  assessment: z.object({ assessable_sub_competencies: z.array(z.string()), task_ids: z.array(z.string()) }),
  /** assessment-level sub-competencies; share splits the market weight in the gap engine */
  sub_competencies: z.array(z.object({ id: z.string(), label: z.string(), share: z.number().min(0).max(1) })),
  status: z.enum(["active", "deprecated"]),
  replaced_by: z.string().optional(),
  version: z.number().int().min(1),
  provenance: z.object({ source: z.string(), created: z.string(), changed: z.string().optional(), change_note: z.string().optional() }),
  review: z.object({ status: z.enum(["draft", "reviewed"]), reviewed_by: z.string().nullable(), reviewed_at: z.string().nullable() }),
  last_verified: z.string().nullable(),
});
export type Competency = z.infer<typeof Competency>;

export const CompetencyModel = z.object({
  framework: z.literal("meritly-competency-model"),
  version: z.string(),
  published_at: z.string(),
  previous_version: z.string().nullable(),
  migrated_from: z.string().optional(),
  notes: z.string(),
  domains: z.array(z.object({ id: z.string(), label: z.string() })),
  pathways: z.array(z.object({ id: z.enum(PATHWAYS), label: z.string() })),
  competencies: z.array(Competency),
});
export type CompetencyModel = z.infer<typeof CompetencyModel>;

/** Structural checks beyond the schema: unique IDs, known references, valid regexes. */
export function validateModel(m: CompetencyModel): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  for (const c of m.competencies) {
    if (ids.has(c.id)) errs.push(`duplicate id ${c.id}`);
    ids.add(c.id);
  }
  const domains = new Set(m.domains.map((d) => d.id));
  const subIds = new Set(m.competencies.flatMap((c) => c.sub_competencies.map((s) => s.id)));
  for (const c of m.competencies) {
    if (!domains.has(c.domain)) errs.push(`${c.id}: unknown domain ${c.domain}`);
    if (c.parent && !ids.has(c.parent)) errs.push(`${c.id}: unknown parent ${c.parent}`);
    for (const p of c.prerequisites) if (!ids.has(p)) errs.push(`${c.id}: unknown prerequisite ${p}`);
    for (const p of Object.keys(c.pathways)) if (!(PATHWAYS as readonly string[]).includes(p)) errs.push(`${c.id}: unknown pathway ${p}`);
    for (const s of c.assessment.assessable_sub_competencies) if (!subIds.has(s) && !ids.has(s)) errs.push(`${c.id}: unknown assessable ${s}`);
    if (c.status === "deprecated" && !c.replaced_by) errs.push(`${c.id}: deprecated without replaced_by`);
    const seen = new Set<string>();
    for (const a of c.aliases) {
      const k = a.text.toLowerCase();
      if (seen.has(k)) errs.push(`${c.id}: duplicate alias "${a.text}"`);
      seen.add(k);
      if (a.kind === "pattern") {
        if (!a.pattern) errs.push(`${c.id}: pattern alias without pattern`);
        else try { new RegExp(a.pattern, "i"); } catch { errs.push(`${c.id}: invalid pattern ${a.pattern}`); }
      }
      for (const r of a.context?.reject ?? []) try { new RegExp(r, "i"); } catch { errs.push(`${c.id}: invalid reject ${r}`); }
    }
  }
  // An alias may belong to only one competency, otherwise mapping is not deterministic.
  const owner = new Map<string, string>();
  for (const c of m.competencies) for (const a of c.aliases) {
    if (a.kind === "pattern") continue;
    const k = a.text.toLowerCase();
    if (owner.has(k) && owner.get(k) !== c.id) errs.push(`alias "${a.text}" in both ${owner.get(k)} and ${c.id}`);
    owner.set(k, c.id);
  }
  return errs;
}

export function parseModel(json: unknown): CompetencyModel {
  const m = CompetencyModel.parse(json);
  const errs = validateModel(m);
  if (errs.length) throw new Error(`competency model invalid:\n${errs.join("\n")}`);
  return m;
}

/** The legacy taxonomy shape used by the gap engine and the existing extractor. */
export function toLegacyTaxonomy(m: CompetencyModel): Taxonomy & { notes: string; source_model: string } {
  return {
    version: m.published_at,
    notes: `GENERATED from data/competency/model.json ${m.version} by scripts/intel/export-taxonomy.ts. Do not edit by hand.`,
    source_model: m.version,
    skills: m.competencies.filter((c) => c.status === "active").map((c) => ({
      id: c.id,
      label: c.label,
      aliases: c.aliases.filter((a) => a.kind !== "pattern").map((a) => a.text.toLowerCase()).filter((a) => a !== c.label.toLowerCase()),
      prerequisites: c.prerequisites,
      ...(c.sub_competencies.length ? { competencies: c.sub_competencies } : {}),
    })),
  };
}

export const competencyById = (m: CompetencyModel) => new Map(m.competencies.map((c) => [c.id, c]));
