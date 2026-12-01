/**
 * Pipeline: alias resolution, ambiguous terms, skill extraction, experience and family
 * classification, deduplication, validation, determinism.
 * Job descriptions here are SYNTHETIC test inputs written for these tests, not market data.
 */
import { describe, expect, it } from "vitest";
import modelJson from "@/data/competency/model.json";
import legacyTaxonomy from "@/data/taxonomy/skills.json";
import { parseModel, toLegacyTaxonomy, validateModel } from "@/lib/intel/competency/model";
import { AliasMatcher, isAccepted } from "@/lib/intel/competency/matcher";
import { ASSESSABLE } from "@/lib/engine/graph";
import { extractSkills, band } from "@/lib/intel/pipeline/skills";
import { classifyExperience } from "@/lib/intel/pipeline/experience";
import { classifyFamilies, distinctiveCompetencies, referenceMatches, titleFamilies } from "@/lib/intel/pipeline/classify";
import { normaliseLocation, parseDate, parseSalaryText, validateAndClean } from "@/lib/intel/pipeline/validate";
import { processPostings } from "@/lib/intel/pipeline/process";
import type { SourcePosting } from "@/lib/intel/pipeline/types";

const model = parseModel(modelJson);
const matcher = new AliasMatcher(model);
const accepted = (t: string) => [...new Set(matcher.match(t).filter(isAccepted).map((m) => m.competency_id))].sort();
const ref = { esco: [{ uri: "u:da", label: "data analyst", code: "2511.3", version: "v1.2.1", labels: ["data analyst", "data analysts"] }], nco: [{ code: "2512.0205", title: "Junior Software Developer" }] };

let seq = 0;
const post = (over: Partial<SourcePosting>): SourcePosting => ({
  source: "manual", source_record_id: `t${++seq}`, batch_id: "test:b1", licence: "test_fixture", url: null, title: "Data Analyst", company: "Acme Analytics Pvt Ltd",
  location_text: "Bengaluru, Karnataka, India", posted_at_raw: "2026-11-20", retrieved_at: "2026-11-29T10:00:00Z", text_completeness: "full", raw_sha256: `h${seq}`,
  description: "Requirements:\n- Strong SQL and Excel\n- Dashboards in Power BI\nNice to have:\n- Python\nFreshers can apply.", ...over,
});

describe("competency model", () => {
  it("validates: unique ids, known references, compilable patterns, one owner per alias", () => {
    expect(validateModel(model)).toEqual([]);
  });
  it("generated skills.json matches the model (no drift)", () => {
    expect(legacyTaxonomy).toEqual(JSON.parse(JSON.stringify(toLegacyTaxonomy(model))));
  });
  it("assessment coverage in the model matches the graded competencies the engine knows", () => {
    expect(new Set(model.competencies.flatMap((c) => c.assessment.assessable_sub_competencies))).toEqual(ASSESSABLE);
  });
  it("keeps distinct abilities apart instead of merging them", () => {
    const ids = new Set(model.competencies.map((c) => c.id));
    for (const id of ["sql", "sql.query_optimisation", "databases.relational", "databases", "machine_learning", "ml.model_evaluation", "python"]) expect(ids.has(id)).toBe(true);
  });
});

describe("alias resolution", () => {
  it.each([
    ["Postgres and PostgreSQL", ["sql"]],
    ["JS / JavaScript for the web frontend", ["javascript"]],
    ["ML and Machine Learning models", ["machine_learning"]],
    ["NLP / Natural Language Processing", ["nlp"]],
    ["data visualisation and data visualization", ["data_visualization"]],
    ["cross-validation, cross validation", ["ml.model_evaluation"]],
    ["Node.js, NodeJS and Node JS services", ["nodejs"]],
  ])("%s", (text, ids) => expect(accepted(text)).toEqual(ids));

  it("maps one phrase to several distinct competencies (the brief's example)", () => {
    expect(accepted("Experience writing complex SQL queries and optimising relational database performance.")).toEqual(["databases.relational", "sql", "sql.query_optimisation"]);
  });
  it("prefers the longer alias of another competency (snowflake schema is data modelling)", () => {
    expect(accepted("Design a snowflake schema")).toEqual(["data_modeling"]);
    expect(accepted("Load data into Snowflake")).toEqual(["sql"]);
  });
});

describe("ambiguous terms are not mapped without context", () => {
  it.each([
    ["You will excel in a fast-paced team.", "excel"],
    ["The rest of the team works remotely.", "rest_api"],
    ["Ten years in R&D leadership.", "r_lang"],
    ["We go live next quarter.", "backend_languages"],
    ["Own regression testing of releases.", "statistics"],
    ["This role is reporting to the CFO.", "data_visualization"],
    ["Mix 5 ml of buffer.", "machine_learning"],
    ["Pays (République centrafricaine)", "r_lang"],
  ])("%s", (text, id) => expect(accepted(text)).not.toContain(id));
  it("maps them when the sentence gives technical context", () => {
    expect(accepted("Statistical analysis in R and Python")).toContain("r_lang");
    expect(accepted("Build REST services in Go and Java")).toEqual(expect.arrayContaining(["rest_api", "backend_languages", "java"]));
    expect(accepted("Advanced Excel and pivot tables")).toContain("excel");
    expect(accepted("Linear regression and hypothesis testing")).toContain("statistics");
  });
  it("records rejected and unresolved ambiguous mentions on the record", () => {
    const r = extractSkills("Requirements:\n- You will excel in a fast-paced team\n- SQL", matcher);
    expect(r.rejected_mentions).toEqual([expect.objectContaining({ competency_id: "excel", validation: "rejected_context" })]);
    expect(r.skills.map((s) => s.competency_id)).toEqual(["sql"]);
  });
});

describe("skill extraction", () => {
  const r = extractSkills("About us:\nWe are a SQL-first analytics company.\nRequirements:\n- Strong SQL and Excel\n- Bachelor's degree in Mathematics\nNice to have:\n- Tableau\nResponsibilities:\n- Build weekly dashboards in Power BI", matcher);
  const by = new Map(r.skills.map((s) => [s.competency_id, s]));
  it("classifies required / preferred / mentioned from sections and cues", () => {
    expect(by.get("sql")!.class).toBe("required");
    expect(by.get("excel")!.class).toBe("required");
    expect(by.get("tableau")!.class).toBe("preferred");
    expect(by.get("power_bi")!.class).toBe("mentioned");
  });
  it("keeps supporting text, alias and validation for every mention", () => {
    expect(by.get("tableau")!.mentions[0]).toMatchObject({ alias: "tableau", validation: "unambiguous", section: "preferred", excerpt: "Tableau" });
  });
  it("skips degree lines (education, not a skill)", () => {
    expect(by.has("math")).toBe(false);
  });
  it("scores confidence by match type and section; blurbs are low and not counted", () => {
    const blurb = extractSkills("About us:\nWe are a leading provider of Kubernetes hosting.", matcher).skills.find((s) => s.competency_id === "devops")!;
    expect(blurb.confidence).toBe("low");
    expect(blurb.counted).toBe(false);
    expect(band(0.9)).toBe("high");
    expect(band(0.7)).toBe("medium");
    expect(band(0.54)).toBe("low");
  });
});

describe("experience classification", () => {
  it.each([
    ["Data Analyst Intern", "Work with our team.", "internship", "title_rule"],
    ["Data Analyst", "Experience: 0-1 years in analytics.", "fresher", "explicit_years"],
    ["Data Analyst", "0-2 years of experience with SQL.", "0_2", "explicit_years"],
    ["Data Analyst", "Minimum 3 years experience in BI.", "2_5", "explicit_years"],
    ["Data Analyst", "7+ years of experience leading teams.", "senior", "explicit_years"],
    ["Data Analyst", "Freshers can apply. Strong SQL.", "fresher", "explicit_phrase"],
    ["Senior Data Analyst", "Own the KPI stack.", "senior", "title_rule"],
  ])("%s | %s -> %s", (title, text, cls, method) => {
    const e = classifyExperience(title, text);
    expect(e.class).toBe(cls);
    expect(e.method).toBe(method);
  });
  it("does not treat 'Junior' in the title as evidence", () => {
    const e = classifyExperience("Junior Data Analyst", "Work on dashboards.");
    expect(e.class).toBe("unknown");
    expect(e.notes.join(" ")).toMatch(/Junior.*not treated as evidence/);
  });
  it("uses the lowest stated requirement and notes conflicts", () => {
    const e = classifyExperience("Data Analyst", "1-3 years of experience in SQL. 5+ years of experience preferred for leads.");
    expect(e).toMatchObject({ class: "0_2", min_years: 1, max_years: 3 });
    expect(e.notes[0]).toMatch(/2 different year requirements/);
  });
});

describe("occupation family classification", () => {
  const distinctive = distinctiveCompetencies(model);
  const skills = (t: string) => extractSkills(t, matcher).skills;
  it("classifies by title with high confidence", () => {
    expect(classifyFamilies("Data Analyst", [], distinctive)).toEqual([expect.objectContaining({ family: "data_analyst", role: "primary", confidence: "high", method: "title_rule" })]);
    expect(titleFamilies("Senior AIML Engineer").families).toEqual(["ml_engineer"]);
  });
  it("does not treat a generic software title as backend evidence", () => {
    expect(titleFamilies("Software Engineer")).toEqual({ families: [], generic: true });
    expect(classifyFamilies("Software Engineer", [], distinctive)).toEqual([]);
    const f = classifyFamilies("Software Engineer", skills("Requirements:\n- Java, Spring Boot, REST APIs, OOP and unit testing"), distinctive);
    expect(f[0]).toMatchObject({ family: "backend_dev", role: "primary", confidence: "medium", method: "description_competencies" });
  });
  it("supports overlapping families and leaves non-target roles unclassified", () => {
    const f = classifyFamilies("Data Analyst - ML", [], distinctive);
    expect(f.map((x) => [x.family, x.role])).toEqual([["ml_engineer", "primary"], ["data_analyst", "secondary"]]);
    expect(classifyFamilies("Sales Executive", skills("Requirements:\n- Communication"), distinctive)).toEqual([]);
  });
  it("needs two distinctive competencies for a bare Analyst title", () => {
    expect(classifyFamilies("Analyst", skills("Requirements:\n- Advanced Excel and dashboards"), distinctive)[0]).toMatchObject({ family: "data_analyst", confidence: "medium" });
    expect(classifyFamilies("Analyst", skills("Requirements:\n- Advanced Excel"), distinctive)).toEqual([]);
  });
  it("records ESCO and NCO 2015 title matches for traceability", () => {
    expect(referenceMatches("Data Analyst", ref).esco).toMatchObject({ code: "2511.3", match: "exact" });
    expect(referenceMatches("Junior Software Developer", ref).nco2015).toMatchObject({ code: "2512.0205", match: "exact" });
  });
});

describe("validation and cleaning", () => {
  it("rejects unusable postings with a reason instead of dropping them", () => {
    expect(validateAndClean(post({ description: "" }), "2026-11-30").base).toMatchObject({ status: "rejected", rejection_reason: "missing description" });
    expect(validateAndClean(post({ title: "" }), "2026-11-30").base.rejection_reason).toBe("missing title");
  });
  it("flags invalid and future dates, non-India locations and missing salary", () => {
    expect(parseDate("not a date", "2026-11-30").flag).toBe("invalid_posted_date");
    expect(parseDate("2027-05-01", "2026-11-30").flag).toBe("invalid_posted_date");
    expect(parseDate("2026-11-20", "2026-11-30")).toEqual({ date: "2026-11-20", flag: null });
    expect(validateAndClean(post({ location_text: "London, United Kingdom" }), "2026-11-30").base.quality_flags).toContain("non_india_location");
    expect(validateAndClean(post({}), "2026-11-30").base.quality_flags).toContain("missing_salary");
  });
  it("normalises Indian city aliases and INR salary text", () => {
    expect(normaliseLocation("Gurgaon, Haryana, India")).toMatchObject({ city: "Gurugram", state: "Haryana", country: "India" });
    expect(normaliseLocation("Bangalore Urban")).toMatchObject({ city: "Bengaluru" });
    expect(parseSalaryText("4-6 LPA")).toEqual({ min: 400000, max: 600000, period: "year" });
    expect(parseSalaryText("₹25,000 - ₹30,000 per month")).toEqual({ min: 25000, max: 30000, period: "month" });
    expect(parseSalaryText("competitive")).toBeNull();
  });
});

describe("deduplication and determinism", () => {
  it("merges re-observations, marks near-duplicates and cross-source duplicates, keeps them all", () => {
    const a = post({ source_record_id: "same", batch_id: "b1" });
    const a2 = post({ source_record_id: "same", batch_id: "b2", retrieved_at: "2026-11-29T11:00:00Z" });
    const near = post({ source_record_id: "copy", description: a.description + " ", retrieved_at: "2026-11-29T12:00:00Z" });
    const snippet = post({ source: "adzuna", source_record_id: "adz1", text_completeness: "snippet", description: "Strong SQL needed for this data analyst role in Bengaluru with dashboards ...", licence: "adzuna_trial_evaluation" });
    const other = post({ source_record_id: "other", title: "Backend Developer", description: "Build REST APIs in Java. Requirements: Spring Boot." });
    const { records, stats } = processPostings([a, a2, near, snippet, other], { model, ref, asOf: "2026-11-30T00:00:00Z" });
    expect(stats.merged_reobservations).toBe(1);
    expect(records.find((r) => r.id === "mn-same")!.batch_ids).toEqual(["b1", "b2"]);
    expect(records.find((r) => r.id === "mn-copy")).toMatchObject({ status: "duplicate", duplicate_of: "mn-same" });
    expect(records.find((r) => r.id === "adz-adz1")).toMatchObject({ status: "duplicate", duplicate_reason: expect.stringContaining("cross-source") });
    expect(records.find((r) => r.id === "mn-other")!.status).toBe("valid");
    expect(records.length).toBe(4);
  });
  it("identical inputs and versions give byte-identical records", () => {
    const inputs = [post({ source_record_id: "d1" }), post({ source_record_id: "d2", title: "ML Engineer", description: "Requirements:\n- Python, scikit-learn, model evaluation\n- 0-2 years of experience" })];
    const ctx = { model, ref, asOf: "2026-11-30T00:00:00Z" };
    expect(JSON.stringify(processPostings(inputs, ctx).records)).toBe(JSON.stringify(processPostings(structuredClone(inputs), ctx).records));
  });
});
