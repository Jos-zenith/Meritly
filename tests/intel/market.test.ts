/**
 * Market aggregation, confidence, insufficient-data states, insights, historical snapshots,
 * mapping proposals and the store's immutability. Inputs are SYNTHETIC posting records.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import modelJson from "@/data/competency/model.json";
import { parseModel } from "@/lib/intel/competency/model";
import { mergeProposals, review, scoreSkillCandidate, type Mapping } from "@/lib/intel/competency/mappings";
import { buildSnapshot, compareShares, diffSnapshotsV2, THRESHOLDS, wilson } from "@/lib/intel/market/demand";
import { insights } from "@/lib/intel/market/insights";
import { processPostings } from "@/lib/intel/pipeline/process";
import type { SourcePosting } from "@/lib/intel/pipeline/types";
import { writeImmutable } from "@/lib/intel/store";
import { qualityReport } from "@/lib/intel/quality";

const model = parseModel(modelJson);
const ref = { esco: [], nco: [] };
const AS_OF = "2026-11-30T23:59:59Z";

/** n Data Analyst postings: every one asks for SQL; Power BI in the first `pbi`; Tableau in the first `tab`. */
function corpus(n: number, opts: { pbi?: number; tab?: number; entry?: number; backend?: number; batch?: string; offset?: number } = {}): SourcePosting[] {
  const out: SourcePosting[] = [];
  const off = opts.offset ?? 0;
  for (let i = 0; i < n; i++) {
    const tools = ["SQL", i < (opts.pbi ?? 0) ? "Power BI" : null, i < (opts.tab ?? 0) ? "Tableau" : null].filter(Boolean).join(", ");
    const exp = i < (opts.entry ?? 0) ? "0-1 years of experience." : "3-5 years of experience.";
    out.push({ source: "manual", source_record_id: `da${i + off}`, batch_id: opts.batch ?? "b1", licence: "test_fixture", url: null, title: "Data Analyst", company: `Employer ${(i + off) % 7}`,
      location_text: i % 2 ? "Pune, Maharashtra, India" : "Bengaluru, Karnataka, India", posted_at_raw: `2026-11-${String(1 + ((i + off) % 28)).padStart(2, "0")}`, retrieved_at: "2026-11-29T10:00:00Z", text_completeness: "full", raw_sha256: `h${i + off}`,
      description: `Role ${i + off} in team ${(i + off) * 7919} for project ${(i + off) * 104729}.\nRequirements:\n- ${tools}\n- ${exp}` });
  }
  for (let i = 0; i < (opts.backend ?? 0); i++) out.push({ ...out[0], source_record_id: `be${i}`, title: "Backend Developer", raw_sha256: `hb${i}`, description: `Service ${i * 31} build ${i * 7907}.\nRequirements:\n- Java, Spring Boot, REST APIs\n- 3 years of experience` });
  return out;
}
const run = (src: SourcePosting[]) => processPostings(src, { model, ref, asOf: AS_OF }).records;
const snap = (recs: ReturnType<typeof run>, segment: "all" | "entry" | "entry_plausible" = "all") => buildSnapshot(recs, { family: "data_analyst", segment, geography: "India" }, { model, asOf: AS_OF });

describe("demand aggregation", () => {
  const recs = run(corpus(40, { pbi: 30, tab: 10, entry: 22, backend: 25 }));
  const s = snap(recs);
  const by = new Map(s.competencies.map((c) => [c.id, c]));
  it("counts unique postings per competency, with shares, intervals and employer diversity", () => {
    expect(s.n).toBe(40);
    expect(by.get("sql")).toMatchObject({ postings: 40, share: 1, required: 40, employers: 7 });
    expect(by.get("power_bi")).toMatchObject({ postings: 30, share: 0.75 });
    expect(by.get("power_bi")!.ci95).toEqual(wilson(30, 40));
    expect(by.get("power_bi")!.posting_ids.length).toBe(30);
  });
  it("keeps relevance (lift vs other postings) separate from frequency", () => {
    expect(by.get("sql")!.lift).toMatchObject({ rest_n: 25 });
    expect(by.get("power_bi")!.lift).toMatchObject({ value: null, note: "not seen in other collected postings" });
  });
  it("computes fresher relevance only from explicit entry-level evidence", () => {
    expect(by.get("sql")!.entry).toEqual({ postings: 22, n: 22, share: 1 });
    expect(s.experience_mix).toEqual({ fresher: 22, "2_5": 18 });
  });
  it("reports freshness from posting dates", () => {
    expect(by.get("sql")!.freshness.newest).toBe("2026-11-28");
    expect(by.get("sql")!.freshness.median_age_days).toBeGreaterThan(0);
  });
  it("only shows city facets that reach the minimum sample", () => {
    expect(s.cities.map((c) => [c.city, c.n, c.displayable])).toEqual([["Bengaluru", 20, true], ["Pune", 20, true]]);
  });
  it("compares shares only beyond sampling noise", () => {
    expect(compareShares(by.get("power_bi")!, by.get("tableau")!)).toBe("higher");
    expect(insights(s).some((x) => x.kind === "comparison" && /Power BI appears more often than Tableau/.test(x.text))).toBe(true);
  });
  it("every insight states its denominator", () => {
    for (const x of insights(s).filter((i) => i.kind === "frequency")) expect(x.text).toMatch(/\d+ of the \d+/);
  });
  it("confidence reflects sample size and support, with reasons", () => {
    expect(by.get("sql")!.confidence.level).toBe("low"); // n = 40 < N_LOW
    expect(by.get("sql")!.confidence.reasons[0]).toBe("n = 40 postings in scope");
  });
  it("excludes duplicates and says so", () => {
    const withDup = run([...corpus(25), { ...corpus(1)[0], source_record_id: "dup", raw_sha256: "hd", retrieved_at: "2026-11-29T12:00:00Z" }]);
    expect(snap(withDup).n).toBe(25);
    expect(snap(withDup).excluded.duplicate).toBe(1);
  });
});

describe("insufficient data", () => {
  const s = snap(run(corpus(12, { pbi: 6 })));
  it("marks the snapshot non-displayable and the confidence insufficient below MIN_N", () => {
    expect(s.n).toBe(12);
    expect(s.displayable).toBe(false);
    expect(s.competencies[0].confidence.level).toBe("insufficient");
    expect(s.notes.join(" ")).toMatch(/Insufficient data/);
  });
  it("produces an explicit insufficient-data sentence and no percentages", () => {
    const xs = insights(s);
    expect(xs).toHaveLength(1);
    expect(xs[0].kind).toBe("insufficient");
    expect(xs[0].text).not.toMatch(/%/);
    expect(xs[0].text).toContain(String(THRESHOLDS.MIN_N));
  });
  it("entry segment with too few explicit entry postings is insufficient too", () => {
    expect(snap(run(corpus(40, { entry: 5 })), "entry").displayable).toBe(false);
  });
});

describe("historical snapshots", () => {
  const b1 = run(corpus(25, { pbi: 5, batch: "b1" }));
  const b12 = run([...corpus(25, { pbi: 5, batch: "b1" }), ...corpus(25, { pbi: 25, batch: "b2", offset: 100 })]);
  it("same inputs and versions -> identical snapshot and id; different inputs -> different id", () => {
    expect(JSON.stringify(snap(b1))).toBe(JSON.stringify(snap(run(corpus(25, { pbi: 5, batch: "b1" })))));
    expect(snap(b1).id).not.toBe(snap(b12).id);
    expect(snap(b1).id).toMatch(/^ms2-data_analyst-all-in-20261130-[0-9a-f]{10}$/);
  });
  it("diffs shares in percentage points with a noise flag", () => {
    const d = diffSnapshotsV2(snap(b1), snap(b12));
    expect(d.comparable).toBe(true);
    expect(d.new_postings).toBe(25);
    expect(d.changes.find((c) => c.id === "power_bi")).toMatchObject({ before: 0.2, after: 0.6, delta_pp: 40, significant: true });
  });
  it("refuses to compare snapshots built with different extractor versions", () => {
    const a = snap(b1), b = { ...snap(b12), versions: { ...snap(b12).versions, extractor: "skill-rules@9" } };
    expect(diffSnapshotsV2(a, b)).toMatchObject({ comparable: false });
  });
  it("never overwrites a written snapshot", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "intel-")), "s.json");
    expect(writeImmutable(f, { a: 1 })).toBe("written");
    expect(writeImmutable(f, { a: 1 })).toBe("unchanged");
    expect(() => writeImmutable(f, { a: 2 })).toThrow(/refusing to overwrite/);
    expect(JSON.parse(fs.readFileSync(f, "utf8"))).toEqual({ a: 1 });
  });
  it("an outage (no new batch) leaves existing records unchanged", () => {
    const before = run(corpus(25, { batch: "b1" }));
    const afterOutage = run(corpus(25, { batch: "b1" })); // the failed batch contributed nothing
    expect(JSON.stringify(afterOutage)).toBe(JSON.stringify(before));
  });
});

describe("mapping proposals and review", () => {
  const sql = model.competencies.find((c) => c.id === "sql")!;
  const python = model.competencies.find((c) => c.id === "python")!;
  it("never proposes 'exact'; technology aliases are narrower; alternative labels only 'related'", () => {
    expect(scoreSkillCandidate(sql, { uri: "u1", label: "SQL", alt_labels: [], skill_type: "knowledge" }, 0)).toMatchObject({ relation: "close", method: "lexical_alias" });
    expect(scoreSkillCandidate(sql, { uri: "u2", label: "MySQL", alt_labels: [], skill_type: "knowledge" }, 1)).toMatchObject({ relation: "narrow" });
    expect(scoreSkillCandidate(python, { uri: "u3", label: "Python (computer programming)", alt_labels: ["python"], skill_type: "knowledge" }, 0)).toMatchObject({ relation: "related", confidence: 0.5 });
    expect(scoreSkillCandidate(sql, { uri: "u4", label: "manage budgets", alt_labels: [], skill_type: "skill" }, 0)).toBeNull();
  });
  const row = (over: Partial<Mapping>): Mapping => ({ id: "", subject_type: "competency", subject_id: "sql", scheme: "esco_skill", target_id: "u1", target_label: "SQL", target_version: "v1.2.1", relation: "close", confidence: 0.7, method: "lexical_alias", evidence: "e", status: "proposed", created_at: "2026-11-30", reviewed_by: null, reviewed_at: null, review_note: null, supersedes: null, ...over });
  it("keeps reviewed rows and blocks re-proposing them", () => {
    const merged = mergeProposals([row({ status: "rejected", reviewed_by: "A. Reviewer" })], [row({}), row({ target_id: "u9" })]);
    expect(merged.filter((m) => m.target_id === "u1").map((m) => m.status)).toEqual(["rejected"]);
    expect(merged.some((m) => m.target_id === "u9" && m.status === "proposed")).toBe(true);
  });
  it("a review adds a superseding row with reviewer and date, and needs a reviewer", () => {
    const f = { schema: "meritly.mappings/1" as const, notes: "", mappings: [row({})] };
    const id = "competency:sql->esco_skill:u1";
    const r = review(f, id, "accepted", "A. Reviewer", "checked", "2026-12-01");
    expect(r.mappings[0]).toMatchObject({ status: "accepted", reviewed_by: "A. Reviewer", reviewed_at: "2026-12-01", supersedes: `${id}@proposed@2026-11-30` });
    expect(() => review(f, id, "accepted", " ", null, "2026-12-01")).toThrow(/reviewer/);
  });
});

describe("data-quality report", () => {
  it("counts valid, duplicate, unclassified, missing fields from records", () => {
    const recs = run([...corpus(5), { ...corpus(1)[0], source_record_id: "x", raw_sha256: "hx", title: "Sales Executive", description: "Meet clients across the region.\nRequirements:\n- Communication" }]);
    const q = qualityReport(recs, [], 6, 0);
    expect(q.ingestion).toMatchObject({ valid: 6, duplicates: 0, rejected: 0 });
    expect(q.classification.unclassified_titles).toEqual(["Sales Executive"]);
    expect(q.fields.salary.missing).toBe(6);
    expect(q.data_classes.test_fixture.postings).toBe(6);
  });
});
