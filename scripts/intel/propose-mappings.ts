/**
 * Generate mapping PROPOSALS into data/competency/mappings.json:
 *   pnpm intel:mappings
 *
 *   competency -> ESCO skill        lexical label/alias evidence from ESCO search candidates
 *   pathway    -> ESCO occupation   the curated reference selection (scripts/intel/refresh-esco.ts)
 *   pathway    -> ISCO-08 unit group via the ESCO occupations' broaderIscoGroup
 *   pathway    -> NCO 2015 family   NCO family code = ISCO-08 unit group code, documented in
 *                                   NCO 2015 Vol I printed p. 26 ("The first four digits of NCO – 2015
 *                                   will represent the Family (Unit Group in ISCO)")
 * Nothing here is accepted automatically. Review with scripts/intel/review.ts.
 */
import "../env";
import path from "node:path";
import model from "@/data/competency/model.json";
import { parseModel } from "@/lib/intel/competency/model";
import { Mapping, MappingFile, mergeProposals, scoreSkillCandidate } from "@/lib/intel/competency/mappings";
import type { EscoOccupation, EscoSkill } from "@/lib/intel/providers/esco";
import { latestEscoDir, loadNco, REFERENCE_OCCUPATIONS } from "@/lib/intel/reference";
import { readJson, writeJson } from "@/lib/intel/store";

const FILE = path.join(process.cwd(), "data", "competency", "mappings.json");

function main() {
  const now = new Date().toISOString().slice(0, 10);
  const m = parseModel(model);
  const dir = latestEscoDir();
  if (!dir) throw new Error("run pnpm intel:esco first");
  const version = path.basename(dir);
  const skills = new Map(readJson<{ skills: EscoSkill[] }>(`${dir}/skills.json`, { skills: [] }).skills.map((s) => [s.uri, s]));
  const occs = readJson<{ occupations: EscoOccupation[] }>(`${dir}/occupations.json`, { occupations: [] }).occupations;
  const cands = readJson<{ candidates: { competency_id: string; query: string; hits: { uri: string }[] }[] }>(`${dir}/competency-candidates.json`, { candidates: [] }).candidates;
  const base = { created_at: now, reviewed_by: null, reviewed_at: null, review_note: null, supersedes: null, status: "proposed" as const };
  const out: Mapping[] = [];

  for (const c of m.competencies) {
    const scored = new Map<string, Mapping>();
    for (const q of cands.filter((x) => x.competency_id === c.id)) q.hits.forEach((h, rank) => {
      const s = skills.get(h.uri);
      if (!s) return;
      const sc = scoreSkillCandidate(c, s, rank);
      if (!sc) return;
      const prev = scored.get(s.uri);
      if (!prev || prev.confidence < sc.confidence) scored.set(s.uri, { ...base, id: "", subject_type: "competency", subject_id: c.id, scheme: "esco_skill", target_id: s.uri, target_label: `${s.label} (${s.skill_type})`, target_version: version, ...sc, evidence: `${sc.evidence}; ESCO search "${q.query}"` });
    });
    out.push(...[...scored.values()].sort((a, b) => b.confidence - a.confidence || a.target_id.localeCompare(b.target_id)).slice(0, 3));
  }

  const nco = loadNco();
  for (const r of REFERENCE_OCCUPATIONS) {
    const o = occs.find((x) => x.uri === r.uri);
    if (!o) continue;
    out.push({ ...base, id: "", subject_type: "pathway", subject_id: r.pathway, scheme: "esco_occupation", target_id: o.uri, target_label: `${o.label} (${o.code})`, target_version: version, relation: r.relation, confidence: r.relation === "close" ? 0.6 : 0.4, method: "curated_selection", evidence: `${r.reason}; selected from ESCO search results` });
    if (r.relation !== "close") continue;
    for (const g of o.isco_groups) {
      if (!g.code) continue;
      if (!out.some((x) => x.subject_id === r.pathway && x.scheme === "isco08" && x.target_id === g.code))
        out.push({ ...base, id: "", subject_type: "pathway", subject_id: r.pathway, scheme: "isco08", target_id: g.code, target_label: g.title, target_version: "ISCO-08", relation: "broad", confidence: 0.5, method: "via_esco_occupation", evidence: `ESCO '${o.label}' sits in ISCO-08 unit group ${g.code}` });
      const fam = nco.find((n) => n.level === "family" && n.code === g.code);
      if (fam && !out.some((x) => x.subject_id === r.pathway && x.scheme === "nco2015" && x.target_id === fam.code))
        out.push({ ...base, id: "", subject_type: "pathway", subject_id: r.pathway, scheme: "nco2015", target_id: fam.code, target_label: fam.title, target_version: "NCO 2015", relation: "broad", confidence: 0.5, method: "documented_code_alignment", evidence: `NCO 2015 family ${fam.code} = ISCO-08 unit group ${g.code} (NCO 2015 Vol I p. 26; record from PDF p. ${fam.source.pdf_page})` });
    }
  }
  for (const x of out) x.id = `${x.subject_type}:${x.subject_id}->${x.scheme}:${x.target_id}`;

  const prev = readJson<MappingFile>(FILE, { schema: "meritly.mappings/1", notes: "", mappings: [] });
  const merged = mergeProposals(prev.mappings, out);
  writeJson(FILE, {
    schema: "meritly.mappings/1",
    notes: "External taxonomy mappings for Meritly competencies and pathways. status 'proposed' = generated and unreviewed: never present as fact. The generator never proposes 'exact'. Review with `pnpm intel:review`. ESCO: CC BY 4.0, European Commission. NCO 2015: DGE, Ministry of Labour & Employment, Government of India.",
    mappings: merged,
  } satisfies MappingFile);
  const by = (k: string) => merged.filter((x) => x.scheme === k).length;
  const mapped = new Set(merged.filter((x) => x.scheme === "esco_skill").map((x) => x.subject_id));
  console.log(`[mappings] ${merged.length} rows: esco_skill ${by("esco_skill")} (${mapped.size}/${m.competencies.length} competencies have a candidate), esco_occupation ${by("esco_occupation")}, isco08 ${by("isco08")}, nco2015 ${by("nco2015")}; reviewed ${merged.filter((x) => x.status !== "proposed").length}`);
  console.log(`[mappings] no ESCO candidate: ${m.competencies.filter((c) => !mapped.has(c.id)).map((c) => c.id).join(", ")}`);
}

main();
