/**
 * Market weights (4.3), deterministic:
 *
 *   for each JD j and canonical skill s:
 *     r = 1.0 required | 0.5 preferred | 0.3 only mentioned in responsibilities/tools
 *     a = 1.5 if the JD discloses an assessment that tests s, else 1.0
 *     d = exp(-age_days / 90)        age from posted_at, else retrieved_at
 *     contribution = r * a * d
 *   weight(s, role) = min(100, 100 * sum_j contribution / sum_j d_j)
 *     (max_possible per JD = required, no assessment bonus = d_j; the 1.5 bonus can push to the cap)
 *   support(s, role) = number of JDs mentioning s (+ their ids)
 *   band: High >= 60, Medium 30-59, Low < 30
 */
import { band, SkillWeight, Taxonomy } from "@/lib/engine/graph";
import type { StructuredJD } from "./types";

export const DECAY_DAYS = 90;

export const ageDays = (jd: Pick<StructuredJD, "posted_at" | "retrieved_at">, now: Date) =>
  Math.max(0, (now.getTime() - new Date(jd.posted_at ?? jd.retrieved_at).getTime()) / 86_400_000);

export function computeWeights(jds: StructuredJD[], tax: Taxonomy, now: Date): SkillWeight[] {
  const label = new Map(tax.skills.map((s) => [s.id, s.label]));
  const decay = jds.map((j) => Math.exp(-ageDays(j, now) / DECAY_DAYS));
  const denom = decay.reduce((a, b) => a + b, 0);
  const acc = new Map<string, { sum: number; ids: string[]; req: number; pref: number }>();
  jds.forEach((j, i) => {
    const d = decay[i];
    const r = new Map<string, number>();
    for (const s of j.mapped.mentioned) r.set(s, 0.3);
    for (const s of j.mapped.preferred) r.set(s, 0.5);
    for (const s of j.mapped.required) r.set(s, 1.0);
    for (const [s, rv] of r) {
      const a = j.mapped.assessed.includes(s) ? 1.5 : 1.0;
      const e = acc.get(s) ?? { sum: 0, ids: [], req: 0, pref: 0 };
      e.sum += rv * a * d;
      e.ids.push(j.id);
      if (rv === 1) e.req++;
      if (rv === 0.5) e.pref++;
      acc.set(s, e);
    }
  });
  return [...acc.entries()]
    .map(([skill, e]) => {
      const weight = denom > 0 ? Math.min(100, Math.round((100 * e.sum) / denom)) : 0;
      return { skill, label: label.get(skill) ?? skill, weight, band: band(weight), support: e.ids.length, jd_ids: e.ids, required_count: e.req, preferred_count: e.pref };
    })
    .sort((a, b) => b.weight - a.weight || b.support - a.support || a.skill.localeCompare(b.skill));
}
