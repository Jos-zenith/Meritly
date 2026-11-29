import { describe, expect, it } from "vitest";
import { fromApify, htmlToText, toIsoDate } from "@/lib/market/adapters/apify";

describe("Apify adapter", () => {
  const desc = "<p>Requirements:</p><ul><li>Strong SQL</li><li>Power BI is a plus</li></ul>";

  it("maps common Apify field names and strips HTML", () => {
    const p = fromApify({
      id: "4401234567", title: "Junior Data Analyst", companyName: "Acme", location: "Pune, Maharashtra, India",
      link: "https://in.linkedin.com/jobs/view/junior-data-analyst-at-acme-4401234567?refId=x", postedAt: "2026-11-20",
      descriptionHtml: desc, seniorityLevel: "Entry level", employmentType: "Full-time", retrieved_at: "2026-11-30T00:00:00Z",
    })!;
    expect(p).toMatchObject({ source: "linkedin", source_job_id: "4401234567", title: "Junior Data Analyst", company: "Acme", posted_at: "2026-11-20", url: "https://www.linkedin.com/jobs/view/4401234567", seniority: "Entry level" });
    expect(p.description_text).toContain("- Strong SQL");
    expect(p.description_text).not.toContain("<li>");
  });

  it("handles alternative names, nested company and epoch dates", () => {
    const p = fromApify({ jobUrl: "https://www.linkedin.com/jobs/view/123456789", jobTitle: "BI Analyst", company: { name: "Beta" }, listedAt: 1763596800000, description: "Work with SQL daily." })!;
    expect(p.source_job_id).toBe("123456789");
    expect(p.company).toBe("Beta");
    expect(p.posted_at).toBe("2025-11-20");
  });

  it("drops poster/recruiter fields: they never reach the RawPosting", () => {
    const p = fromApify({ id: "1", title: "Data Analyst", description: "SQL", posterFullName: "Ananya Sharma", posterProfileUrl: "https://linkedin.com/in/ananya" })!;
    expect(JSON.stringify(p)).not.toMatch(/Ananya|linkedin\.com\/in/);
  });

  it("does not guess relative dates; leaves plain text alone", () => {
    expect(toIsoDate("2 weeks ago")).toBeUndefined();
    expect(htmlToText("plain text")).toBe("plain text");
  });

  it("skips items without an id or description", () => {
    expect(fromApify({ title: "No id", description: "x" })).toBeNull();
    expect(fromApify({ id: "9", title: "No description" })).toBeNull();
  });
});
