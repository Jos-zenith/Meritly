/**
 * Market data for the app: always the committed snapshot
 * (data/jd/jd_structured.jsonl + data/market/snapshots.json), so the product
 * runs with no scraper and no database. Each snapshot carries its build date.
 */
import "server-only";
import fs from "node:fs";
import path from "node:path";
import taxonomyJson from "@/data/taxonomy/skills.json";
import { competencyNodes, Taxonomy } from "@/lib/engine/graph";
import type { CompetencyNode } from "@/lib/engine/types";
import { diffSnapshots, MarketSnapshot, SnapshotDiff } from "@/lib/market/snapshot";
import type { Role, StructuredJD } from "@/lib/market/types";

export const taxonomy = taxonomyJson as Taxonomy;

let jdCache: StructuredJD[] | null = null;
let snapCache: MarketSnapshot[] | null = null;

export function allJDs(): StructuredJD[] {
  if (jdCache) return jdCache;
  const f = path.join(process.cwd(), "data", "jd", "jd_structured.jsonl");
  jdCache = fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return jdCache!;
}

export function allSnapshots(): MarketSnapshot[] {
  if (snapCache) return snapCache;
  const f = path.join(process.cwd(), "data", "market", "snapshots.json");
  snapCache = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : [];
  return snapCache!;
}

export function snapshotsFor(role: Role): MarketSnapshot[] {
  return allSnapshots().filter((s) => s.role === role).sort((a, b) => a.built_at.localeCompare(b.built_at));
}

export function latestSnapshot(role: Role): MarketSnapshot | null {
  const s = snapshotsFor(role);
  return s.length ? s[s.length - 1] : null;
}

export function latestDiff(role: Role): SnapshotDiff | null {
  const s = snapshotsFor(role);
  return s.length >= 2 ? diffSnapshots(s[s.length - 2], s[s.length - 1]) : null;
}

export function jdsFor(role: Role): StructuredJD[] {
  const snap = latestSnapshot(role);
  const ids = new Set(snap?.jd_ids ?? []);
  return allJDs().filter((j) => ids.has(j.id)).sort((a, b) => (b.posted_at ?? "").localeCompare(a.posted_at ?? ""));
}

export function jdById(id: string): StructuredJD | null {
  return allJDs().find((j) => j.id === id) ?? null;
}

/** Competency nodes of a role graph (what the gap map and readiness use). */
export function roleNodes(role: Role): CompetencyNode[] {
  const snap = latestSnapshot(role);
  return snap ? competencyNodes(snap.weights, taxonomy, { minWeight: 10, max: 18 }) : [];
}

export function skillLabel(id: string): string {
  for (const s of taxonomy.skills) {
    if (s.id === id) return s.label;
    const c = s.competencies?.find((x) => x.id === id);
    if (c) return c.label;
  }
  return id;
}
