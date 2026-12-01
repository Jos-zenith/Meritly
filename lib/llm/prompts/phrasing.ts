/**
 * FAST-tier phrasing prompts. The LLM only phrases what deterministic code decided:
 *  - roadmap: may not add, remove or reorder items (IDs validated one-to-one)
 *  - taste recommendation: ranking is computed; the LLM writes the reason lines
 *  - project brief: framing text for a freshly generated dataset
 * Each has a deterministic template fallback.
 */
import { z } from "zod/v4";
import { callStructured } from "../client";

export const PHRASING_VERSION = "phrasing@1";
/** Roadmap phrasing only: v2 adds observed-evidence facts and resource validation (Persona 05). */
export const ROADMAP_PHRASING_VERSION = "phrasing@2";

// ------------------------------------------------------------------ roadmap

export interface PhraseItem {
  id: string;
  kind: string;
  title: string;
  focus: string;
  evidence_rule: string;
  deliverable: string;
  facts: { label: string; weight: number; band: string; support: number; state: string; level: number; observed?: string | null }[];
}

/** Resources a phrasing may name: only those already in the item (approved library). */
export function validateRoadmapPhrasing(items: PhraseItem[], out: { id: string; why: string; deliverable: string; title: string }[]): string | null {
  for (const o of out) {
    const it = items.find((i) => i.id === o.id);
    if (!it) continue;
    const text = `${o.title} ${o.why} ${o.deliverable}`;
    if (/https?:\/\/|www\./i.test(text)) return `item ${o.id}: do not include links`;
    if (/\b(certificat\w*|udemy|coursera|bootcamp|nanodegree)\b/i.test(text) && !/\b(certificat\w*|udemy|coursera|bootcamp|nanodegree)\b/i.test(`${it.title} ${it.deliverable}`)) return `item ${o.id}: do not recommend courses or certificates that are not part of the item`;
    const observed = it.facts.find((f) => f.observed)?.observed;
    if (observed && !/fail|missed|did not pass|didn't pass/i.test(o.why)) return `item ${o.id}: "why" must cite the observed result: ${observed}`;
    if (!observed && /\byou failed\b/i.test(o.why)) return `item ${o.id}: no failure was observed for this item; do not claim one`;
  }
  return null;
}

const RoadmapOut = z.object({ items: z.array(z.object({ id: z.string(), title: z.string(), why: z.string(), deliverable: z.string() })) });

export async function phraseRoadmap(items: PhraseItem[], ctx: { roleLabel: string; jdCount: number; hoursPerWeek: number }, sessionId?: string | null) {
  const ids = items.map((i) => i.id);
  return callStructured({
    callType: "roadmap_phrasing",
    promptVersion: ROADMAP_PHRASING_VERSION,
    system: `You phrase items of a student's week-by-week roadmap. A deterministic scheduler already chose and ordered the items: you must return EXACTLY the same item ids in EXACTLY the same order, one entry each. Never add, drop, merge or reorder items.
For each item write:
- title: max 8 words, concrete.
- why: one sentence that cites (a) how many of the JDs mention the skill (use the given support number and JD count) and (b) the student's own evidence: when a fact has "observed", cite that observed result (e.g. "your last attempt failed the fan-out check"); otherwise the state (e.g. "not yet assessed"). Never claim a failure that is not given. Use only the given facts.
- deliverable: one concrete thing the student hands in, consistent with the evidence rule.
- Do not name courses, certificates, websites or links. The item's own resources are shown separately.`,
    user: `ROLE: ${ctx.roleLabel}. JDs in the market snapshot: ${ctx.jdCount}. Student hours/week: ${ctx.hoursPerWeek}.\nITEMS (JSON):\n${JSON.stringify(items)}`,
    schema: RoadmapOut,
    sessionId,
    validate: (d) => {
      const got = d.items.map((i) => i.id);
      if (!(got.length === ids.length && got.every((g, i) => g === ids[i]))) return `Item ids must be exactly ${JSON.stringify(ids)} in this order; got ${JSON.stringify(got)}.`;
      return validateRoadmapPhrasing(items, d.items);
    },
  });
}

const STATE_TEXT: Record<string, string> = {
  weakness: "you attempted it and failed a hidden test",
  unassessed: "not assessed yet",
  recalled: "recalled only (no applied evidence yet)",
  stale: "your evidence is older than 60 days",
  strength: "applied (L2), not yet defended",
};

export function templatePhrase(it: PhraseItem, jdCount: number): { title: string; why: string; deliverable: string } {
  const f = it.facts[0];
  const obs = it.facts.find((x) => x.observed)?.observed;
  const why = f
    ? `${f.label} appears in ${f.support} of ${jdCount} JDs (weight ${f.weight}, ${f.band}); ${obs ? `your last attempt ${obs}` : STATE_TEXT[f.state] ?? f.state}.`
    : "Turns your evidence into applications.";
  return { title: it.title, why, deliverable: it.deliverable };
}

// ------------------------------------------------------------------ taste recommendation

const TasteOut = z.object({ recommendations: z.array(z.object({ role: z.string(), reason: z.string() })), next_step: z.string() });

export async function phraseTaste(ranked: { role: string; label: string; performance: number | null; interest: number; score: number; detail: string }[], interests: string[], sessionId?: string | null) {
  const top = ranked.slice(0, 2);
  return callStructured({
    callType: "taste_recommendation",
    promptVersion: PHRASING_VERSION,
    system: `You write short role recommendations for a student who is unsure which tech role to pursue. The ranking is already computed; return exactly the given top roles in the given order. Each reason is one sentence that cites the student's actual taste-task result (given) and, if relevant, their stated interests. Then one concrete next step. No hype, no promises about jobs.`,
    user: `INTERESTS: ${interests.join(", ") || "none given"}\nTOP ROLES (in order, JSON): ${JSON.stringify(top)}`,
    schema: TasteOut,
    sessionId,
    validate: (d) => (d.recommendations.map((r) => r.role).join() === top.map((t) => t.role).join() ? null : `Return exactly these roles in order: ${top.map((t) => t.role).join(", ")}`),
  });
}

// ------------------------------------------------------------------ project brief

const ProjectOut = z.object({ title: z.string(), scenario: z.string(), brief: z.string(), deliverable: z.string() });

export async function phraseProject(input: { competencyLabel: string; taskTitle: string; rules: string[]; datasetSummary: string }, sessionId?: string | null) {
  return callStructured({
    callType: "project_brief",
    promptVersion: PHRASING_VERSION,
    system: `You write a short practical project brief for a student, framed as a realistic request at QuickKart (a fictional quick-commerce startup). The task, rules and output columns are FIXED (they are graded by hidden tests) and must not change: you only write the framing. Title max 8 words; scenario 2 sentences (who is asking and why); brief 2-3 sentences that point at the competency to practise; deliverable 1 sentence.`,
    user: `COMPETENCY TO PRACTISE: ${input.competencyLabel}\nUNDERLYING TASK: ${input.taskTitle}\nFIXED RULES:\n${input.rules.map((r) => `- ${r}`).join("\n")}\nDATASET: ${input.datasetSummary}`,
    schema: ProjectOut,
    sessionId,
  });
}
