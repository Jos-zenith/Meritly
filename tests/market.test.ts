import { describe, expect, it } from "vitest";
import { scrubPII, excerptOf, canonicalLinkedInUrl } from "@/lib/market/scrub";
import { classifyRole, dedupe, experienceMinYears, isFresherLevel } from "@/lib/market/normalise";
import { buildIndex, mapSkill } from "@/lib/market/taxonomy-map";
import { spanGuard } from "@/lib/market/extract";
import { ruleExtract } from "@/lib/market/rule-extract";
import { computeWeights } from "@/lib/market/weights";
import { buildSnapshot, diffSnapshots } from "@/lib/market/snapshot";
import { fromLinkedIn } from "@/lib/market/adapters/linkedin";
import type { Taxonomy } from "@/lib/engine/graph";
import type { RawPosting, StructuredJD } from "@/lib/market/types";
import taxonomyJson from "@/data/taxonomy/skills.json";

const tax = taxonomyJson as Taxonomy;

describe("PII scrub", () => {
  it("removes emails, phone numbers, profile links and recruiter names", () => {
    const s = scrubPII("Send CV to priya.hr@acme.co.in or call +91 98765 43210 / 9876543210. Recruiter: Ananya Sharma. linkedin.com/in/ananya-s-123 Regards, Rahul Verma");
    expect(s).not.toMatch(/@acme/);
    expect(s).not.toMatch(/98765/);
    expect(s).not.toMatch(/9876543210/);
    expect(s).not.toMatch(/ananya-s-123/);
    expect(s).not.toMatch(/Ananya Sharma/);
    expect(s).not.toMatch(/Rahul Verma/);
    expect(s).toContain("[email removed]");
    expect(s).toContain("[phone removed]");
  });
  it("keeps years, salaries and skills intact", () => {
    const s = scrubPII("0-2 years experience, 4.5 LPA, SQL and Power BI, 2026 batch");
    expect(s).toBe("0-2 years experience, 4.5 LPA, SQL and Power BI, 2026 batch");
  });
  it("excerpt is at most 200 characters and scrubbed", () => {
    const e = excerptOf("Contact hr@x.com ".repeat(40));
    expect(e.length).toBeLessThanOrEqual(200);
    expect(e).not.toMatch(/hr@x\.com/);
  });
  it("strips tracking parameters from job URLs", () => {
    expect(canonicalLinkedInUrl("https://in.linkedin.com/jobs/view/data-analyst-at-x-4446724293?position=1&refId=abc", "4446724293")).toBe("https://www.linkedin.com/jobs/view/4446724293");
  });
});

describe("normalise", () => {
  it("parses minimum years of experience", () => {
    expect(experienceMinYears("Requires 3-5 years of experience in SQL")).toBe(3);
    expect(experienceMinYears("0-2 years experience")).toBe(0);
    expect(experienceMinYears("Experience: 4+ years")).toBe(4);
    expect(experienceMinYears("Freshers welcome")).toBeNull();
  });
  it("drops senior titles and >2 years requirements", () => {
    expect(isFresherLevel({ title: "Senior Data Analyst", description_text: "" }).ok).toBe(false);
    expect(isFresherLevel({ title: "Data Analyst", description_text: "3+ years of experience" }).ok).toBe(false);
    expect(isFresherLevel({ title: "Data Analyst", description_text: "1-2 years of experience" }).ok).toBe(true);
  });
  it("classifies roles from titles", () => {
    expect(classifyRole("Junior Data Analyst")).toBe("data_analyst");
    expect(classifyRole("Associate ML Engineer")).toBe("ml_engineer");
    expect(classifyRole("React Developer")).toBe("frontend_fullstack");
    expect(classifyRole("Backend Developer (Node.js)")).toBe("backend_dev");
    expect(classifyRole("Chef")).toBe("other");
  });
  it("dedupes by id, then near-duplicates by shingle Jaccard >= 0.85", () => {
    const base = (id: string, desc: string): RawPosting => ({ source: "linkedin", source_job_id: id, url: "", title: "Data Analyst", company: "Acme", location: "Pune", retrieved_at: "2026-11-29", description_text: desc });
    const long = "We are hiring a data analyst to build SQL reports and dashboards for the operations team using Power BI and Excel every week. ".repeat(3);
    const { kept, dropped } = dedupe([base("1", long), base("1", long), base("2", long + " Apply now."), base("3", "Completely different role writing Java microservices for payments with Spring Boot and Kafka in a fast moving team.")]);
    expect(kept.map((k) => k.source_job_id)).toEqual(["1", "3"]);
    expect(dropped.map((d) => d.reason)).toEqual(["same source_job_id", "near-duplicate"]);
  });
  it("maps the scraper's native fields", () => {
    const p = fromLinkedIn({ position: "Data Analyst", company: "X", location: "Pune", date: "2026-11-20", jobUrl: "https://in.linkedin.com/jobs/view/data-analyst-at-x-123456?trk=1", description: "desc", retrieved_at: "2026-11-29T00:00:00Z", salary: "Not specified" })!;
    expect(p).toMatchObject({ source: "linkedin", source_job_id: "123456", title: "Data Analyst", posted_at: "2026-11-20", url: "https://www.linkedin.com/jobs/view/123456" });
    expect(p.salary_text).toBeUndefined();
  });
});

describe("taxonomy mapping", () => {
  const idx = buildIndex(tax);
  it("exact alias, then normalised fuzzy", () => {
    expect(mapSkill("SQL", idx)).toBe("sql");
    expect(mapSkill("MS-Excel", idx)).toBe("excel");
    expect(mapSkill("Strong Power BI skills", idx)).toBe("power_bi");
    expect(mapSkill("Tableu", idx)).toBe("tableau"); // edit distance 1
    expect(mapSkill("R", idx)).toBe("r_lang");
  });
  it("never invents a canonical skill", () => {
    expect(mapSkill("underwater basket weaving", idx)).toBeNull();
  });
});

describe("extraction guards", () => {
  it("drops skills whose evidence span is not in the JD text", () => {
    const text = "Requirements: Strong SQL skills. Power BI is a plus.";
    const ex = ruleExtract(text, tax);
    const forged = { ...ex, required_skills: [...ex.required_skills, { name: "Python", evidence_span: "Expert Python developer" }] };
    const g = spanGuard(forged, text);
    expect(g.dropped).toBe(1);
    expect(g.ex.required_skills.map((s) => s.name)).toContain("SQL querying");
  });
  it("rule extractor reads required vs preferred sections", () => {
    const ex = ruleExtract("What you need:\n- Strong SQL\n- Excel\nNice to have:\n- Tableau\nResponsibilities:\n- Build weekly dashboards", tax);
    expect(ex.required_skills.map((s) => s.name)).toEqual(expect.arrayContaining(["SQL querying", "Excel / Spreadsheets"]));
    expect(ex.preferred_skills.map((s) => s.name)).toContain("Tableau");
    expect(ex.responsibilities).toContain("Build weekly dashboards");
  });
});

const jd = (id: string, mapped: Partial<StructuredJD["mapped"]>, posted: string): StructuredJD => ({
  id, source: "linkedin", source_job_id: id, url: "", title: "Data Analyst", company: "X", location: "", posted_at: posted, retrieved_at: posted, role: "data_analyst", excerpt: "",
  extraction: {} as StructuredJD["extraction"], extraction_method: "rules", extraction_model: null, prompt_version: "rules@1",
  mapped: { required: [], preferred: [], mentioned: [], assessed: [], ...mapped }, unmapped_skills: [], dropped_spans: 0, status: "ok",
});

describe("weights", () => {
  const now = new Date("2026-11-29T00:00:00Z");
  it("required in every fresh JD = 100; preferred = 50; mentioned = 30", () => {
    const jds = [jd("a", { required: ["sql"], preferred: ["excel"], mentioned: ["python"] }, "2026-11-29"), jd("b", { required: ["sql"], preferred: ["excel"], mentioned: ["python"] }, "2026-11-29")];
    const w = Object.fromEntries(computeWeights(jds, tax, now).map((x) => [x.skill, x.weight]));
    expect(w).toEqual({ sql: 100, excel: 50, python: 30 });
  });
  it("recency decay down-weights old JDs; assessment bonus raises a skill", () => {
    const jds = [jd("new", { required: ["sql"] }, "2026-11-29"), jd("old", { required: ["excel"], assessed: ["excel"] }, "2026-08-31")];
    const w = Object.fromEntries(computeWeights(jds, tax, now).map((x) => [x.skill, x.weight]));
    const dOld = Math.exp(-90 / 90);
    expect(w.sql).toBe(Math.round(100 / (1 + dOld)));
    expect(w.excel).toBe(Math.round((100 * 1.5 * dOld) / (1 + dOld)));
  });
  it("snapshot diff reports weight moves and new JDs", () => {
    const s1 = buildSnapshot("data_analyst", [jd("a", { required: ["sql"] }, "2026-11-20")], tax, new Date("2026-11-20T12:00:00Z"), "s1");
    const s2 = buildSnapshot("data_analyst", [jd("a", { required: ["sql"] }, "2026-11-20"), jd("b", { required: ["power_bi"] }, "2026-11-28")], tax, now, "s2");
    const d = diffSnapshots(s1, s2);
    expect(d.new_jds).toBe(1);
    expect(d.changes.find((c) => c.skill === "power_bi")!.before).toBe(0);
  });
});
