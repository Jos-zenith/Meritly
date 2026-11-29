/**
 * Market snapshots: one per role per build, so a rebuild on new data yields a
 * real diff ("Power BI weight 48 -> 63, +9 JDs since 20 Nov").
 */
import type { SkillWeight, Taxonomy } from "@/lib/engine/graph";
import type { Role, StructuredJD } from "./types";
import { computeWeights } from "./weights";

export interface MarketSnapshot {
  id: string;
  role: Role;
  built_at: string;
  jd_ids: string[];
  jd_count: number;
  date_range: { from: string; to: string } | null;
  methods: Record<string, number>;
  weights: SkillWeight[];
}

export function buildSnapshot(role: Role, jds: StructuredJD[], tax: Taxonomy, now: Date, id: string): MarketSnapshot {
  const usable = jds.filter((j) => j.role === role && j.status === "ok");
  const dates = usable.map((j) => (j.posted_at ?? j.retrieved_at).slice(0, 10)).sort();
  const methods: Record<string, number> = {};
  for (const j of usable) methods[j.extraction_method] = (methods[j.extraction_method] ?? 0) + 1;
  return {
    id,
    role,
    built_at: now.toISOString(),
    jd_ids: usable.map((j) => j.id),
    jd_count: usable.length,
    date_range: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    methods,
    weights: computeWeights(usable, tax, now),
  };
}

export interface SnapshotDiff {
  from: { id: string; built_at: string; jd_count: number };
  to: { id: string; built_at: string; jd_count: number };
  new_jds: number;
  changes: { skill: string; label: string; before: number; after: number; delta: number }[];
}

export function diffSnapshots(prev: MarketSnapshot, next: MarketSnapshot, minDelta = 3): SnapshotDiff {
  const before = new Map(prev.weights.map((w) => [w.skill, w]));
  const after = new Map(next.weights.map((w) => [w.skill, w]));
  const skills = new Set([...before.keys(), ...after.keys()]);
  const changes = [...skills]
    .map((s) => {
      const b = before.get(s)?.weight ?? 0, a = after.get(s)?.weight ?? 0;
      return { skill: s, label: after.get(s)?.label ?? before.get(s)?.label ?? s, before: b, after: a, delta: a - b };
    })
    .filter((c) => Math.abs(c.delta) >= minDelta)
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  const prevIds = new Set(prev.jd_ids);
  return {
    from: { id: prev.id, built_at: prev.built_at, jd_count: prev.jd_count },
    to: { id: next.id, built_at: next.built_at, jd_count: next.jd_count },
    new_jds: next.jd_ids.filter((i) => !prevIds.has(i)).length,
    changes,
  };
}
