/**
 * Data-quality report: computed from the processed records, run logs and snapshots.
 * Every number in it can be recomputed from data/intel/.
 */
import type { PostingRecord } from "@/lib/intel/pipeline/types";
import type { RunLog } from "./store";

export interface QualityReport {
  generated_from: { postings_file: string; as_of: string | null; runs: number };
  data_classes: Record<string, { postings: number; note: string }>;
  ingestion: { total_source_rows: number; unique_postings: number; valid: number; duplicates: number; rejected: number; reobservations_merged: number; rejected_reasons: Record<string, number>; duplicate_reasons: Record<string, number> };
  classification: { classified: number; unclassified: number; multi_family: number; by_family: Record<string, { high: number; medium: number; low_excluded: number }>; unclassified_titles: string[] };
  experience: { by_class: Record<string, number>; by_method: Record<string, number>; with_notes: number };
  skills: { postings_with_skills: number; extracted: number; counted: number; low_confidence_kept_not_counted: number; by_validation: Record<string, number>; rejected_ambiguous_mentions: Record<string, number>; unmapped_terms_top: { term: string; postings: number }[] };
  fields: Record<string, { missing: number; share: number }>;
  flags: Record<string, number>;
  reference_matches: { esco: number; nco2015: number };
  last_successful: Record<string, string | null>;
  failed_runs: { run_id: string; source: string; status: string; errors: string[] }[];
  unconfigured_sources: string[];
}

const tally = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});

export function qualityReport(records: PostingRecord[], runs: RunLog[], sourceRows: number, reobs: number): QualityReport {
  const valid = records.filter((r) => r.status === "valid");
  const fam = (f: string) => ({
    high: valid.filter((r) => r.families.some((x) => x.family === f && x.confidence === "high")).length,
    medium: valid.filter((r) => r.families.some((x) => x.family === f && x.confidence === "medium")).length,
    low_excluded: valid.filter((r) => r.families.some((x) => x.family === f && x.confidence === "low")).length,
  });
  const skills = valid.flatMap((r) => r.skills);
  const um = new Map<string, number>();
  for (const r of valid) for (const t of r.unmapped_terms) um.set(t, (um.get(t) ?? 0) + 1);
  const miss = (pred: (r: PostingRecord) => boolean) => { const k = valid.filter(pred).length; return { missing: k, share: valid.length ? Math.round((k / valid.length) * 1000) / 1000 : 0 }; };
  const lastOk = (src: string) => runs.filter((r) => r.source === src && r.status === "success").map((r) => r.finished_at).sort().pop() ?? null;
  return {
    generated_from: { postings_file: "data/intel/postings/postings.jsonl", as_of: records.map((r) => r.retrieved_at.slice(0, 10)).sort().pop() ?? null, runs: runs.length },
    data_classes: Object.fromEntries(Object.entries(tally(records.map((r) => r.licence))).map(([k, v]) => [k, { postings: v, note: k === "unlicensed_scrape_legacy" ? "Live source data collected by the 29 Nov 2026 LinkedIn scrape. Real postings, but the licence is not cleared." : k.startsWith("adzuna") ? "Live Adzuna API data." : k === "test_fixture" ? "Test fixture, not market data." : "" }])),
    ingestion: {
      total_source_rows: sourceRows, unique_postings: records.length, valid: valid.length,
      duplicates: records.filter((r) => r.status === "duplicate").length, rejected: records.filter((r) => r.status === "rejected").length, reobservations_merged: reobs,
      rejected_reasons: tally(records.filter((r) => r.rejection_reason).map((r) => r.rejection_reason!)),
      duplicate_reasons: tally(records.filter((r) => r.duplicate_reason).map((r) => r.duplicate_reason!)),
    },
    classification: {
      classified: valid.filter((r) => r.families.some((f) => f.confidence !== "low")).length,
      unclassified: valid.filter((r) => !r.families.some((f) => f.confidence !== "low")).length,
      multi_family: valid.filter((r) => r.families.filter((f) => f.confidence !== "low").length > 1).length,
      by_family: Object.fromEntries(["data_analyst", "backend_dev", "ml_engineer", "frontend_fullstack"].map((f) => [f, fam(f)])),
      unclassified_titles: valid.filter((r) => !r.families.some((f) => f.confidence !== "low")).map((r) => r.title).sort(),
    },
    experience: { by_class: tally(valid.map((r) => r.experience.class)), by_method: tally(valid.map((r) => r.experience.method)), with_notes: valid.filter((r) => r.experience.notes.length).length },
    skills: {
      postings_with_skills: valid.filter((r) => r.skills.length).length,
      extracted: skills.length, counted: skills.filter((s) => s.counted).length, low_confidence_kept_not_counted: skills.filter((s) => !s.counted).length,
      by_validation: tally(skills.flatMap((s) => s.mentions.map((m) => m.validation))),
      rejected_ambiguous_mentions: tally(valid.flatMap((r) => r.rejected_mentions.map((m) => `${m.alias} (${m.validation})`))),
      unmapped_terms_top: [...um.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30).map(([term, postings]) => ({ term, postings })),
    },
    fields: {
      description: miss((r) => !r.text.chars), company: miss((r) => !r.company), location: miss((r) => r.quality_flags.includes("missing_location")),
      city: miss((r) => !r.location.city && !r.location.remote), posted_date: miss((r) => !r.posted_at), salary: miss((r) => r.salary.kind === "none"),
      experience_requirement: miss((r) => r.experience.class === "unknown"),
    },
    flags: tally(valid.flatMap((r) => r.quality_flags)),
    reference_matches: { esco: valid.filter((r) => r.reference_matches.esco).length, nco2015: valid.filter((r) => r.reference_matches.nco2015).length },
    last_successful: { esco: lastOk("esco"), nco2015: lastOk("nco2015"), onet: lastOk("onet"), adzuna: lastOk("adzuna"), pipeline: lastOk("pipeline") },
    failed_runs: runs.filter((r) => r.status === "failed" || r.status === "partial").map((r) => ({ run_id: r.run_id, source: r.source, status: r.status, errors: r.errors.slice(0, 3) })),
    unconfigured_sources: [...new Set(runs.filter((r) => r.status === "skipped_unconfigured").map((r) => r.source))].filter((s) => !lastOk(s)),
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function qualityMarkdown(q: QualityReport): string {
  const L: string[] = [];
  L.push(`# Labour-market data quality report`, ``, `Generated from \`${q.generated_from.postings_file}\` (latest retrieval ${q.generated_from.as_of ?? "n/a"}) and ${q.generated_from.runs} run logs in \`data/intel/runs/\`. Regenerate with \`pnpm intel:quality\`.`, ``);
  L.push(`## Data classes`, ``, `| Class | Postings | Note |`, `|---|---|---|`);
  for (const [k, v] of Object.entries(q.data_classes)) L.push(`| ${k} | ${v.postings} | ${v.note} |`);
  L.push(``, `Reference data (ESCO, NCO 2015) is live source data from the providers' official services. O*NET and Adzuna: ${q.unconfigured_sources.length ? q.unconfigured_sources.join(", ") + " not configured (no credentials); no records." : "see run logs."} Test fixtures live only under \`tests/fixtures/intel/\` and never enter these files.`, ``);
  const i = q.ingestion;
  L.push(`## Ingestion`, ``, `| Metric | Count |`, `|---|---|`, `| Source rows read | ${i.total_source_rows} |`, `| Re-observations merged (same posting in a later batch) | ${i.reobservations_merged} |`, `| Unique postings | ${i.unique_postings} |`, `| Valid | ${i.valid} |`, `| Duplicates (kept, excluded from counts) | ${i.duplicates} |`, `| Rejected | ${i.rejected} |`);
  if (Object.keys(i.duplicate_reasons).length) L.push(``, `Duplicate reasons: ${Object.entries(i.duplicate_reasons).map(([k, v]) => `${k} (${v})`).join("; ")}.`);
  if (Object.keys(i.rejected_reasons).length) L.push(``, `Rejection reasons: ${Object.entries(i.rejected_reasons).map(([k, v]) => `${k} (${v})`).join("; ")}.`);
  const c = q.classification;
  L.push(``, `## Occupation classification`, ``, `${c.classified} classified, ${c.unclassified} unclassified, ${c.multi_family} in more than one family.`, ``, `| Family | High confidence | Medium | Low (excluded from aggregates) |`, `|---|---|---|---|`);
  for (const [f, v] of Object.entries(c.by_family)) L.push(`| ${f} | ${v.high} | ${v.medium} | ${v.low_excluded} |`);
  L.push(``, `Unclassified titles: ${c.unclassified_titles.join("; ") || "none"}.`);
  L.push(``, `## Experience`, ``, `| Class | Postings |`, `|---|---|`, ...Object.entries(q.experience.by_class).sort().map(([k, v]) => `| ${k} | ${v} |`), ``, `Method: ${Object.entries(q.experience.by_method).map(([k, v]) => `${k} ${v}`).join(", ")}. ${q.experience.with_notes} postings carry a note (conflicting year requirements, title hints not used as evidence).`);
  const s = q.skills;
  L.push(``, `## Skills`, ``, `| Metric | Count |`, `|---|---|`, `| Posting-competency links extracted | ${s.extracted} |`, `| Counted (confidence high or medium) | ${s.counted} |`, `| Low confidence, kept on the record, not counted | ${s.low_confidence_kept_not_counted} |`, `| Postings with at least one competency | ${s.postings_with_skills} |`);
  L.push(``, `Mention types: ${Object.entries(s.by_validation).map(([k, v]) => `${k} ${v}`).join(", ")}.`, ``, `Ambiguous mentions not mapped: ${Object.entries(s.rejected_ambiguous_mentions).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`);
  L.push(``, `### Unmapped terms (candidates for the competency model; need review, not auto-added)`, ``, s.unmapped_terms_top.map((t) => `${t.term} (${t.postings})`).join(", ") || "none");
  L.push(``, `## Missing fields (valid postings)`, ``, `| Field | Missing | Share |`, `|---|---|---|`, ...Object.entries(q.fields).map(([k, v]) => `| ${k} | ${v.missing} | ${pct(v.share)} |`));
  L.push(``, `Quality flags: ${Object.entries(q.flags).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`, ``, `Reference matches by title: ESCO occupation ${q.reference_matches.esco}, NCO 2015 occupation ${q.reference_matches.nco2015}.`);
  L.push(``, `## Runs`, ``, `| Source | Last successful run |`, `|---|---|`, ...Object.entries(q.last_successful).map(([k, v]) => `| ${k} | ${v ?? "never"} |`));
  if (q.failed_runs.length) L.push(``, `Failed or partial runs: ${q.failed_runs.map((r) => `${r.run_id} (${r.status}: ${r.errors[0] ?? ""})`).join("; ")}.`);
  return L.join("\n") + "\n";
}
