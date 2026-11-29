/**
 * Adapter for the existing `linkedin-jobs-api` scraper output (data/jd/raw/*.jsonl).
 * The scraper's field names (position, jobUrl, date, description, ...) are mapped
 * here so the rest of the pipeline is source-independent.
 */
import { RawPosting } from "../types";
import { canonicalLinkedInUrl } from "../scrub";

export function linkedinJobId(url: string): string | null {
  const m = url.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)/) ?? url.match(/currentJobId=(\d+)/);
  return m ? m[1] : null;
}

export function fromLinkedIn(rec: Record<string, unknown>): RawPosting | null {
  const url = String(rec.jobUrl ?? rec.url ?? "");
  const id = String(rec.source_job_id ?? linkedinJobId(url) ?? "");
  const description = String(rec.description ?? rec.description_text ?? "");
  if (!id || !description) return null;
  const salary = String(rec.salary ?? "");
  const parsed = RawPosting.safeParse({
    source: "linkedin",
    source_job_id: id,
    url: canonicalLinkedInUrl(url, id),
    title: String(rec.position ?? rec.title ?? "").trim(),
    company: String(rec.company ?? "").trim(),
    location: String(rec.location ?? "").trim(),
    posted_at: rec.date ? String(rec.date) : rec.posted_at ? String(rec.posted_at) : undefined,
    retrieved_at: String(rec.retrieved_at ?? ""),
    seniority: rec.seniority ? String(rec.seniority) : undefined,
    description_text: description,
    role_hint: rec.role_hint ? String(rec.role_hint) : undefined,
    salary_text: salary && salary !== "Not specified" ? salary : undefined,
  });
  return parsed.success ? parsed.data : null;
}
