/**
 * Market data for the app. Primary source: the labour-market intelligence engine
 * (data/intel/snapshots, immutable v2 snapshots built from data/intel/postings).
 * Fallback: the legacy committed snapshot files, so the product still runs if no v2
 * snapshot exists. Nothing here calls a provider: ingestion is offline (scripts/intel).
 */
import "server-only";
import fs from "node:fs";
import path from "node:path";
import taxonomyJson from "@/data/taxonomy/skills.json";
import { competencyNodes, Taxonomy } from "@/lib/engine/graph";
import type { CompetencyNode } from "@/lib/engine/types";
import { diffSnapshotsV2, DISPLAYABLE_LICENCES, MarketSnapshotV2, Segment, SEGMENT_LABEL } from "@/lib/intel/market/demand";
import type { LicenceTag, PostingRecord } from "@/lib/intel/pipeline/types";
import type { Mapping, MappingFile } from "@/lib/intel/competency/mappings";
import { VERSIONS } from "@/lib/intel/versions";
import { diffSnapshots, MarketSnapshot, SnapshotDiff } from "@/lib/market/snapshot";
import { ROLES as ROLES_LIST, type Role, type StructuredJD } from "@/lib/market/types";

export const taxonomy = taxonomyJson as Taxonomy;

const DATA = () => path.join(process.cwd(), "data");
let jdCache: StructuredJD[] | null = null;
let snapCache: MarketSnapshot[] | null = null;
let v2Cache: MarketSnapshotV2[] | null = null;
let postingCache: Map<string, PostingRecord> | null = null;

/** Legacy structured JDs (still used for the "day in the role" lines they carry). */
export function allJDs(): StructuredJD[] {
  if (jdCache) return jdCache;
  const f = path.join(DATA(), "jd", "jd_structured.jsonl");
  jdCache = fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return jdCache!;
}

function legacySnapshots(): MarketSnapshot[] {
  if (snapCache) return snapCache;
  const f = path.join(DATA(), "market", "snapshots.json");
  snapCache = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : [];
  return snapCache!;
}

const isCurrent = (s: MarketSnapshotV2) => Object.entries(VERSIONS).every(([k, v]) => s.versions[k] === v);

/** Displayable v2 snapshots (licences in DISPLAYABLE_LICENCES only), oldest first. */
export function snapshotsV2(): MarketSnapshotV2[] {
  if (v2Cache) return v2Cache;
  const dir = path.join(DATA(), "intel", "snapshots");
  const index = fs.existsSync(path.join(dir, "index.json")) ? (JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")).snapshots as { file: string; internal_only: boolean }[]) : [];
  v2Cache = index.filter((e) => !e.internal_only).map((e) => JSON.parse(fs.readFileSync(path.join(dir, e.file), "utf8")) as MarketSnapshotV2)
    .filter((s) => Object.keys(s.inputs.licences).every((l) => DISPLAYABLE_LICENCES.includes(l as LicenceTag)))
    // Same scope, date and batches built by different pipeline versions: the current versions sort last (= latest).
    .sort((a, b) => a.as_of.localeCompare(b.as_of) || a.inputs.batches.length - b.inputs.batches.length || Number(isCurrent(a)) - Number(isCurrent(b)) || a.n - b.n);
  return v2Cache;
}

export function postingsById(): Map<string, PostingRecord> {
  if (postingCache) return postingCache;
  const f = path.join(DATA(), "intel", "postings", "postings.jsonl");
  postingCache = new Map((fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as PostingRecord) : []).map((r) => [r.id, r]));
  return postingCache;
}

export function historyV2(role: Role, segment: Segment, geography = "India"): MarketSnapshotV2[] {
  return snapshotsV2().filter((s) => s.scope.family === role && s.scope.segment === segment && s.scope.geography === geography);
}

export function latestV2(role: Role, segment: Segment): MarketSnapshotV2 | null {
  return historyV2(role, segment).at(-1) ?? null;
}

/**
 * Segment that feeds the gap engine: postings with no explicit requirement above 2 years
 * (closest to Meritly's fresher audience), or all levels when that sample is too small.
 */
export function gapSegment(role: Role): Segment {
  return latestV2(role, "entry_plausible")?.displayable ? "entry_plausible" : "all";
}

function toLegacy(s: MarketSnapshotV2, role: Role): MarketSnapshot {
  return {
    id: s.id, role, built_at: s.as_of, jd_ids: s.inputs.posting_ids, jd_count: s.n, date_range: s.window.from && s.window.to ? { from: s.window.from, to: s.window.to } : null,
    methods: { rules: s.n }, weights: s.priority_weights,
  };
}

/** Snapshot history in the legacy shape (gap engine, roadmap, passport). */
export function snapshotsFor(role: Role): MarketSnapshot[] {
  const v2 = historyV2(role, gapSegment(role));
  if (v2.length) return v2.map((s) => toLegacy(s, role));
  return legacySnapshots().filter((s) => s.role === role).sort((a, b) => a.built_at.localeCompare(b.built_at));
}

export function latestSnapshot(role: Role): MarketSnapshot | null {
  const s = snapshotsFor(role);
  return s.length ? s[s.length - 1] : null;
}

/** Legacy weight diff (only used when no v2 snapshots exist). */
export function latestDiff(role: Role): SnapshotDiff | null {
  const s = snapshotsFor(role);
  return s.length >= 2 ? diffSnapshots(s[s.length - 2], s[s.length - 1]) : null;
}

export function latestDiffV2(role: Role, segment: Segment) {
  const h = historyV2(role, segment);
  return h.length >= 2 ? { ...diffSnapshotsV2(h[h.length - 2], h[h.length - 1]), prev: h[h.length - 2], next: h[h.length - 1] } : null;
}

/** Postings behind a role's current snapshot, in the shape the market and discover pages render. */
export function jdsFor(role: Role, segment?: Segment): StructuredJD[] {
  const snap = latestV2(role, segment ?? gapSegment(role));
  if (!snap) {
    const legacy = latestSnapshot(role);
    const ids = new Set(legacy?.jd_ids ?? []);
    return allJDs().filter((j) => ids.has(j.id)).sort((a, b) => (b.posted_at ?? "").localeCompare(a.posted_at ?? ""));
  }
  const posts = postingsById();
  const legacy = new Map(allJDs().map((j) => [j.id, j]));
  return snap.inputs.posting_ids.map((id) => posts.get(id)).filter((r): r is PostingRecord => !!r).map((r) => {
    const counted = r.skills.filter((s) => s.counted);
    return {
      id: r.id, source: "linkedin", source_job_id: r.source_record_id, url: r.url ?? "", title: r.title, company: r.company, location: r.location.text,
      posted_at: r.posted_at, retrieved_at: r.retrieved_at, role, excerpt: r.text.excerpt,
      extraction: { ...(legacy.get(r.id)?.extraction ?? { responsibilities: [] }), salary_text: r.salary.text ?? (r.salary.min ? `${r.salary.kind === "predicted" ? "Predicted " : ""}INR ${r.salary.min}–${r.salary.max}` : null) } as StructuredJD["extraction"],
      extraction_method: "rules", extraction_model: null, prompt_version: r.versions.extractor,
      mapped: { required: counted.filter((s) => s.class === "required").map((s) => s.competency_id), preferred: counted.filter((s) => s.class === "preferred").map((s) => s.competency_id), mentioned: counted.filter((s) => s.class === "mentioned").map((s) => s.competency_id), assessed: [] },
      unmapped_skills: r.unmapped_terms, dropped_spans: 0, status: "ok",
    } satisfies StructuredJD;
  }).sort((a, b) => (b.posted_at ?? "").localeCompare(a.posted_at ?? ""));
}

/** External classification links for a pathway (proposed or reviewed; never shown as fact unless accepted). */
export function pathwayReferences(role: Role): Mapping[] {
  const f = path.join(DATA(), "competency", "mappings.json");
  if (!fs.existsSync(f)) return [];
  const all = (JSON.parse(fs.readFileSync(f, "utf8")) as MappingFile).mappings;
  return all.filter((m) => m.subject_type === "pathway" && m.subject_id === role && m.status !== "rejected").sort((a, b) => b.confidence - a.confidence);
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

export interface SourceInfo {
  role: Role;
  n: number;
  source: string;
  retrieved: { from: string; to: string } | null;
  posted: { from: string; to: string } | null;
  built_at: string | null;
  method: string;
  segment: string;
  geography: string;
}

const SOURCE_LABEL: Record<string, string> = {
  unlicensed_scrape_legacy: "LinkedIn public job posts (one-off scrape, 29 Nov 2026; licence not cleared)",
  adzuna_licensed: "Adzuna (licensed)",
  user_supplied: "user-supplied JDs",
};

/** Provenance for every market statistic: where, when, how many, which segment, how extracted. */
export function sourceInfo(role: Role, segment?: Segment): SourceInfo {
  const seg = segment ?? gapSegment(role);
  const v2 = latestV2(role, seg);
  if (v2) {
    const posts = postingsById();
    const ret = v2.inputs.posting_ids.map((id) => posts.get(id)?.retrieved_at.slice(0, 10)).filter((x): x is string => !!x).sort();
    return {
      role, n: v2.n, source: Object.keys(v2.inputs.licences).map((l) => SOURCE_LABEL[l] ?? l).join(" + "),
      retrieved: ret.length ? { from: ret[0], to: ret[ret.length - 1] } : null, posted: v2.window.from && v2.window.to ? { from: v2.window.from, to: v2.window.to } : null,
      built_at: v2.as_of, method: `rule-extracted (${v2.versions.extractor})`, segment: SEGMENT_LABEL[seg], geography: v2.scope.geography,
    };
  }
  const snap = latestSnapshot(role);
  const ids = new Set(snap?.jd_ids ?? []);
  const ret = allJDs().filter((j) => ids.has(j.id)).map((j) => j.retrieved_at.slice(0, 10)).sort();
  return {
    role, n: snap?.jd_count ?? 0, source: "LinkedIn public job posts (scraped, India, entry level)", retrieved: ret.length ? { from: ret[0], to: ret[ret.length - 1] } : null,
    posted: snap?.date_range ?? null, built_at: snap?.built_at ?? null, method: snap ? Object.entries(snap.methods).map(([m, c]) => `${c} ${m === "llm" ? "LLM-extracted" : "rule-extracted"}`).join(", ") : "",
    segment: "fresher-level", geography: "India",
  };
}

/** Totals for headline copy: unique valid postings, how many fall in the four covered roles. */
export function marketTotals() {
  const posts = [...postingsById().values()].filter((r) => r.status === "valid");
  if (posts.length) {
    const inRoles = posts.filter((r) => r.families.some((f) => f.confidence !== "low")).length;
    const ret = posts.map((r) => r.retrieved_at.slice(0, 10)).sort();
    return { inRoles, allKept: posts.length, other: posts.length - inRoles, retrieved: ret[0] ?? null };
  }
  const roles = ROLES_LIST.map((r) => latestSnapshot(r)?.jd_count ?? 0);
  const all = allJDs().filter((j) => j.status === "ok");
  const ret = all.map((j) => j.retrieved_at.slice(0, 10)).sort();
  return { inRoles: roles.reduce((a, b) => a + b, 0), allKept: all.length, other: all.filter((j) => j.role === "other").length, retrieved: ret[0] ?? null };
}
