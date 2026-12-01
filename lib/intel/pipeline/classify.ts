/**
 * Occupation-family classification. A posting can belong to zero, one or
 * several Meritly pathways; "unclassified" (no family) is a valid outcome.
 *
 * Evidence:
 *   title rules      the tested title patterns from lib/market/normalise.ts. One family -> high;
 *                    several (e.g. "Data Analyst - ML") -> primary by the established precedence
 *                    (ML > Data Analyst > Frontend > Backend) with medium confidence, others secondary.
 *   generic titles   "Software Engineer", "SDE", "Associate Developer" carry no family by themselves;
 *                    the description decides (below) or the posting stays unclassified.
 *   description      count of DISTINCTIVE competencies of each pathway (core for that pathway and
 *                    for no other) found as required/preferred with confidence >= medium.
 *                    >= 3 adds a secondary family (overlapping roles); it can set the primary only
 *                    when the title gives none, with a margin of >= 2 over the runner-up (low/medium).
 *   query hint       the search query is provenance; it is never used as classification evidence.
 * Reference matches (ESCO occupation, NCO 2015 occupation by title) are recorded for traceability.
 */
import type { CompetencyModel, Pathway } from "@/lib/intel/competency/model";
import { ROLE_RULES } from "@/lib/market/normalise";
import type { FamilyAssignment, PostingRecord, PostingSkill } from "./types";

const ANALYST = /\banalyst\b/i;
const GENERIC = /\b(software (?:engineer|developer|development engineer)|sde\b|associate (?:developer|engineer)|app dev|graduate engineer trainee|engineer trainee|it trainee)/i;

export function distinctiveCompetencies(model: CompetencyModel): Record<Pathway, string[]> {
  const out = { data_analyst: [], backend_dev: [], ml_engineer: [], frontend_fullstack: [] } as Record<Pathway, string[]>;
  for (const c of model.competencies) {
    const core = Object.entries(c.pathways).filter(([, v]) => v === "core").map(([k]) => k as Pathway);
    if (core.length === 1) out[core[0]].push(c.id);
  }
  return out;
}

export function titleFamilies(title: string): { families: Pathway[]; generic: boolean } {
  const t = title.replace(/_/g, " ");
  const fams = ROLE_RULES.filter(([, re]) => re.test(t)).map(([r]) => r as Pathway);
  const generic = GENERIC.test(t);
  // A generic SWE title matched only by the backend rule's "software engineer" alternative is not evidence of backend work.
  if (generic && fams.length === 1 && fams[0] === "backend_dev" && !/\b(back[\s-]?end|java\b|node|python developer|golang|api developer|spring|\.net developer|php developer)/i.test(t)) return { families: [], generic: true };
  return { families: fams, generic };
}

export function classifyFamilies(title: string, skills: PostingSkill[], distinctive: Record<Pathway, string[]>): FamilyAssignment[] {
  const strong = new Set(skills.filter((s) => s.counted && s.class !== "mentioned").map((s) => s.competency_id));
  const desc = (Object.keys(distinctive) as Pathway[]).map((f) => ({ f, hits: distinctive[f].filter((c) => strong.has(c)) })).sort((a, b) => b.hits.length - a.hits.length || a.f.localeCompare(b.f));
  const { families, generic } = titleFamilies(title);
  const out: FamilyAssignment[] = [];
  if (families.length) {
    out.push({ family: families[0], role: "primary", confidence: families.length === 1 ? "high" : "medium", method: families.length === 1 ? "title_rule" : "title_rule_multi", evidence: `title "${title}"` });
    for (const f of families.slice(1)) out.push({ family: f, role: "secondary", confidence: "medium", method: "title_rule_multi", evidence: `title "${title}" also matches` });
  } else {
    const [a, b] = desc;
    // A bare "Analyst" title narrows the field: two distinctive Data Analyst competencies suffice.
    const analyst = ANALYST.test(title) ? desc.find((d) => d.f === "data_analyst" && d.hits.length >= 2 && d.hits.length > (desc.find((x) => x.f !== "data_analyst")?.hits.length ?? 0)) : undefined;
    if (analyst) {
      out.push({ family: "data_analyst", role: "primary", confidence: "medium", method: "description_competencies", evidence: `analyst title; ${analyst.hits.length} distinctive Data Analyst competencies required/preferred: ${analyst.hits.join(", ")}` });
    } else if (a && a.hits.length >= 3 && a.hits.length - (b?.hits.length ?? 0) >= 2) {
      out.push({ family: a.f, role: "primary", confidence: generic ? "medium" : "low", method: "description_competencies", evidence: `${generic ? "generic title; " : ""}${a.hits.length} distinctive competencies required/preferred: ${a.hits.join(", ")}` });
    }
  }
  for (const d of desc) {
    if (d.hits.length >= 3 && !out.some((o) => o.family === d.f)) out.push({ family: d.f, role: out.length ? "secondary" : "primary", confidence: "medium", method: "description_competencies", evidence: `${d.hits.length} distinctive competencies required/preferred: ${d.hits.join(", ")}` });
  }
  if (out.length && !out.some((o) => o.role === "primary")) out[0].role = "primary";
  return out;
}

const normTitle = (s: string) => s.toLowerCase().replace(/[–—_/()-]/g, " ").replace(/\b(senior|sr|junior|jr|lead|trainee|intern|associate|i{1,3}|iv|level \d)\b/g, " ").replace(/[^a-z0-9+# ]/g, " ").replace(/\s+/g, " ").trim();

export interface ReferenceIndex {
  esco: { uri: string; label: string; code: string | null; version: string; labels: string[] }[];
  nco: { code: string; title: string }[];
}

export function referenceMatches(title: string, ref: ReferenceIndex): PostingRecord["reference_matches"] {
  const t = normTitle(title);
  let esco: PostingRecord["reference_matches"]["esco"] = null;
  for (const o of ref.esco) {
    for (const l of o.labels) {
      const n = normTitle(l);
      if (!n || n.length < 4) continue;
      if (t === n) { esco = { uri: o.uri, label: o.label, code: o.code, version: o.version, match: "exact" }; break; }
      if (!esco && ` ${t} `.includes(` ${n} `)) esco = { uri: o.uri, label: o.label, code: o.code, version: o.version, match: "contained" };
    }
    if (esco?.match === "exact") break;
  }
  let nco: PostingRecord["reference_matches"]["nco2015"] = null;
  for (const o of ref.nco) {
    for (const part of o.title.split("/")) {
      const n = normTitle(part.replace(/,\s*other$/i, ""));
      if (!n || n.length < 5) continue;
      if (t === n) { nco = { code: o.code, title: o.title, match: "exact" }; break; }
      if (!nco && ` ${t} `.includes(` ${n} `)) nco = { code: o.code, title: o.title, match: "contained" };
    }
    if (nco?.match === "exact") break;
  }
  return { esco, nco2015: nco };
}
