/**
 * ESCO reference refresh (controlled, offline):
 *   pnpm intel:esco                 fetch the reference occupations, their skills, and
 *                                   ESCO skill candidates for every Meritly competency
 *
 * Writes data/intel/reference/esco/<version>/{occupations,skills,competency-candidates}.json
 * and a run log. Responses are cached in .data/intel-cache/esco (7 days) so a re-run is cheap.
 * Existing reference files are replaced only by a complete successful run.
 */
import "../env";
import model from "@/data/competency/model.json";
import { parseModel } from "@/lib/intel/competency/model";
import { EscoClient, EscoOccupation, EscoSkill, ESCO_BASE, ESCO_VERSION } from "@/lib/intel/providers/esco";
import { ProviderError, ProviderHttp } from "@/lib/intel/providers/http";
import { REFERENCE_OCCUPATIONS } from "@/lib/intel/reference";
import { p, readJson, runId, saveRun, writeJson } from "@/lib/intel/store";


async function main() {
  const started = new Date().toISOString();
  const http = new ProviderHttp({ provider: "esco", cacheDir: ".data/intel-cache/esco", minIntervalMs: 300, timeoutMs: 30_000 });
  const esco = new EscoClient(http, ESCO_VERSION);
  const m = parseModel(model);
  const errors: string[] = [];
  const dir = p("reference", "esco", ESCO_VERSION);

  const occupations: EscoOccupation[] = [];
  for (const r of REFERENCE_OCCUPATIONS) {
    if (occupations.some((o) => o.uri === r.uri)) continue;
    try { occupations.push(await esco.occupation(r.uri)); } catch (e) { errors.push((e as Error).message); }
  }
  const skillUris = [...new Set(occupations.flatMap((o) => [...o.essential_skills, ...o.optional_skills].map((s) => s.uri)))].sort();

  // Candidate ESCO skills for each Meritly competency: search label + first two non-pattern aliases.
  const candidates: { competency_id: string; query: string; hits: { uri: string; title: string; search_hit: string | null }[] }[] = [];
  for (const c of m.competencies) {
    const qs = [c.label, ...c.aliases.filter((a) => a.kind !== "pattern" && !a.ambiguous && a.text.length > 3).map((a) => a.text)].slice(0, 3);
    for (const q of [...new Set(qs.map((x) => x.toLowerCase()))]) {
      try {
        const r = await esco.search(q, "skill", 5, 5);
        candidates.push({ competency_id: c.id, query: q, hits: r.hits.map((h) => ({ uri: h.uri, title: h.title, search_hit: h.search_hit })) });
      } catch (e) { errors.push((e as Error).message); }
    }
  }
  const allSkillUris = [...new Set([...skillUris, ...candidates.flatMap((c) => c.hits.map((h) => h.uri))])].sort();
  const skills: EscoSkill[] = [];
  for (const u of allSkillUris) {
    try { skills.push(await esco.skill(u)); } catch (e) { errors.push((e as Error).message); if (e instanceof ProviderError && e.kind === "auth") break; }
  }

  const finished = new Date().toISOString();
  const ok = errors.length === 0;
  // Retrieval times are when responses were actually fetched from ESCO (cache hits keep their original fetch time).
  const fetched = http.log.filter((l) => l.ok).map((l) => l.fetched_at).sort();
  const meta = { source: "ESCO web service API", base_url: ESCO_BASE, version: ESCO_VERSION, retrieved_from: fetched[0] ?? started, retrieved_to: fetched.at(-1) ?? finished, licence: "CC BY 4.0 (European Commission reuse policy, Decision 2011/833/EU; credit 'ESCO, European Commission', indicate changes)", note: "Reference taxonomy (EU). Not a measure of Indian hiring demand." };
  if (ok || !readJson(`${dir}/occupations.json`, null)) {
    writeJson(`${dir}/occupations.json`, { ...meta, selection: REFERENCE_OCCUPATIONS, occupations });
    writeJson(`${dir}/skills.json`, { ...meta, skills: skills.sort((a, b) => a.uri.localeCompare(b.uri)) });
    writeJson(`${dir}/competency-candidates.json`, { ...meta, candidates });
  }
  saveRun({
    run_id: runId("esco", started), source: "esco", kind: "reference", status: ok ? "success" : occupations.length ? "partial" : "failed", started_at: started, finished_at: finished,
    params: { version: ESCO_VERSION, occupations: REFERENCE_OCCUPATIONS.length },
    counts: { occupations: occupations.length, skills: skills.length, occupation_skill_links: skillUris.length, competency_queries: candidates.length },
    requests: { ok: http.log.filter((l) => l.ok && l.cache !== "hit").length, failed: http.log.filter((l) => !l.ok).length, cache_hits: http.log.filter((l) => l.cache === "hit").length },
    errors: errors.slice(0, 50), versions: { esco: ESCO_VERSION }, notes: ok ? [] : ["Incomplete run: existing reference files were kept."],
  });
  console.log(`[esco] ${ESCO_VERSION}: ${occupations.length} occupations, ${skills.length} skills, ${candidates.length} competency searches, ${errors.length} errors`);
  console.log(`[esco] requests: ${http.log.filter((l) => l.cache === "miss").length} network, ${http.log.filter((l) => l.cache === "hit").length} cached, ${http.log.filter((l) => !l.ok).length} failed`);
}

main().catch((e) => { console.error(e); process.exit(1); });
