/**
 * Paste-a-JD (4.4): extract (FAST-tier LLM, rule fallback), map to the taxonomy,
 * compare with the role graph, and check the viewer's evidence against it.
 */
import { z } from "zod/v4";
import { handler, ok } from "@/lib/api";
import { extractJD } from "@/lib/market/extract";
import { latestSnapshot, taxonomy, skillLabel } from "@/lib/services/market";
import { evaluateCompetency } from "@/lib/evidence/evaluate";
import { legacyState } from "@/lib/evidence/service";
import { claimedCompetencies } from "@/lib/engine/graph";
import { ROLES } from "@/lib/market/types";
import { fromManual } from "@/lib/market/adapters/manual";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = handler(z.object({ text: z.string().min(80, "Paste the full job description (at least a few lines).").max(15000), role: z.enum(ROLES) }), async ({ body, viewer, repo }) => {
  const posting = fromManual({ text: body.text });
  if (!posting) return ok({ error: "That doesn't look like a job description." });
  const t0 = Date.now();
  const ex = await extractJD(posting.description_text, taxonomy, { sessionId: viewer.readOnly ? null : viewer.userId });
  const latency = Date.now() - t0;
  const snap = latestSnapshot(body.role);
  const roleWeights = new Map((snap?.weights ?? []).map((w) => [w.skill, w]));

  const reqs = [...ex.mapped.required.map((s) => ({ skill: s, kind: "required" })), ...ex.mapped.preferred.map((s) => ({ skill: s, kind: "preferred" }))];
  const ledger = viewer.userId ? await repo.listEvidence(viewer.userId) : [];
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  const claimed = claimedCompetencies(profile?.claimed_skills ?? [], taxonomy);
  const skillComps = (skill: string) => {
    const s = taxonomy.skills.find((x) => x.id === skill);
    return s?.competencies?.length ? s.competencies.map((c) => c.id) : [skill];
  };
  const allComps = [...new Set(reqs.flatMap((r) => skillComps(r.skill)))];
  // Same evidence engine as the gap map and passport (one derivation of competency state).
  const [events, subs] = viewer.userId ? await Promise.all([repo.listEvidenceEvents(viewer.userId), repo.listSubmissions(viewer.userId)]) : [[], []];
  const taskOf = new Map(subs.map((x) => [x.id, x.task_id]));
  const ctx = { now: new Date(), submissionAssessment: (id: string | null) => (id ? taskOf.get(id) ?? null : null) };
  const states = new Map(allComps.map((c) => [c, legacyState(evaluateCompetency(c, ledger, events, ctx), ledger, claimed)]));

  const requirements = reqs.map((r) => {
    const comps = skillComps(r.skill).map((c) => ({ id: c, label: skillLabel(c), level: states.get(c)!.level, state: states.get(c)!.state, ai_verified: states.get(c)!.ai_verified, claimed: states.get(c)!.claimed }));
    const evidenced = comps.some((c) => c.level >= 2 && c.state === "strength");
    const span = [...ex.extraction.required_skills, ...ex.extraction.preferred_skills].find((k) => taxonomy.skills.find((s) => s.id === r.skill)?.label === k.name || k.name.toLowerCase().includes(skillLabel(r.skill).toLowerCase().split(" ")[0]))?.evidence_span ?? null;
    const rw = roleWeights.get(r.skill);
    return { skill: r.skill, label: skillLabel(r.skill), kind: r.kind, evidence_span: span, role_weight: rw?.weight ?? null, role_support: rw?.support ?? 0, evidenced, competencies: comps };
  });
  const notInJD = (snap?.weights ?? []).filter((w) => w.band === "High" && !reqs.some((r) => r.skill === w.skill)).map((w) => ({ skill: w.skill, label: w.label, weight: w.weight }));
  return ok({
    method: ex.method,
    model: ex.model,
    note: ex.note,
    latency_ms: latency,
    dropped_spans: ex.dropped_spans,
    unmapped: ex.unmapped_skills,
    extraction: { experience_min_years: ex.extraction.experience_min_years, responsibilities: ex.extraction.responsibilities, assessments_disclosed: ex.extraction.assessments_disclosed, salary_text: ex.extraction.salary_text, ai_requirements: ex.extraction.ai_requirements, education_gates: ex.extraction.education_gates },
    requirements,
    evidenced_count: requirements.filter((r) => r.evidenced).length,
    total: requirements.length,
    role_jd_count: snap?.jd_count ?? 0,
    role_high_not_in_jd: notInJD,
  });
}, { write: false });
