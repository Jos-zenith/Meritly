/**
 * Adapter for Apify LinkedIn job-scraper output (data/jd/raw/apify-*.jsonl).
 * Actors differ in field names, so each field is read from a list of known
 * aliases. Only the RawPosting fields are kept: poster/recruiter names, profile
 * URLs, applicant lists and company employee data are dropped here, before
 * anything is committed.
 */
import { RawPosting } from "../types";
import { canonicalLinkedInUrl } from "../scrub";
import { linkedinJobId } from "./linkedin";

type Rec = Record<string, unknown>;

const first = (r: Rec, keys: string[]): unknown => {
  for (const k of keys) {
    const v = k.split(".").reduce<unknown>((o, p) => (o && typeof o === "object" ? (o as Rec)[p] : undefined), r);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
};
const str = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? "" : String(v).trim());

export function htmlToText(s: string): string {
  if (!/<[a-z][\s\S]*>/i.test(s)) return s;
  return s
    .replace(/<\s*(br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
}

/** ISO date from ISO strings, dates or epoch ms/seconds. Relative strings ("2 weeks ago") give undefined. */
export function toIsoDate(v: unknown): string | undefined {
  if (typeof v === "number") return new Date(v < 1e12 ? v * 1000 : v).toISOString().slice(0, 10);
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  if (typeof v === "string" && /^\d{10,13}$/.test(v)) return toIsoDate(Number(v));
  return undefined;
}

function salaryText(v: unknown): string | undefined {
  if (!v) return undefined;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : "")).filter(Boolean).join(" – ") || undefined;
  return undefined;
}

export function fromApify(rec: Rec): RawPosting | null {
  const url = str(first(rec, ["link", "jobUrl", "url", "jobPostingUrl", "linkedinUrl"]));
  const id = str(first(rec, ["id", "jobId", "job_id", "jobPostingId"])) || linkedinJobId(url) || "";
  const rawDesc = str(first(rec, ["descriptionText", "description", "jobDescription", "descriptionHtml", "description_text"]));
  if (!id || !rawDesc) return null;
  const parsed = RawPosting.safeParse({
    source: "linkedin",
    source_job_id: id,
    url: canonicalLinkedInUrl(url || `https://www.linkedin.com/jobs/view/${id}`, id),
    title: str(first(rec, ["title", "jobTitle", "position", "name"])),
    company: str(first(rec, ["companyName", "company.name", "company", "company_name", "organization"])),
    location: str(first(rec, ["location", "jobLocation", "formattedLocation", "place"])),
    posted_at: toIsoDate(first(rec, ["postedAt", "publishedAt", "postedDate", "listedAt", "datePosted", "postedOn"])),
    retrieved_at: str(first(rec, ["retrieved_at", "scrapedAt", "crawledAt"])) || new Date().toISOString(),
    employment_type: str(first(rec, ["employmentType", "contractType", "jobType"])) || undefined,
    seniority: str(first(rec, ["seniorityLevel", "experienceLevel", "seniority"])) || undefined,
    description_text: htmlToText(rawDesc),
    salary_text: salaryText(first(rec, ["salary", "salaryInfo", "salaryRange", "compensation"])),
  });
  return parsed.success ? parsed.data : null;
}
