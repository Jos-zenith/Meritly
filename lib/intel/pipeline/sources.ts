/**
 * Source adapters -> SourcePosting. Provider field names stop here.
 */
import crypto from "node:crypto";
import { canonicalLinkedInUrl } from "@/lib/market/scrub";
import { linkedinJobId } from "@/lib/market/adapters/linkedin";
import type { AdzunaJob, AdzunaUsage } from "@/lib/intel/providers/adzuna";
import type { SourcePosting } from "./types";

const hash = (x: unknown) => crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex");

/**
 * Legacy LinkedIn scrape (data/jd/raw/linkedin-*.jsonl, 29 Nov 2026). LinkedIn's user
 * agreement prohibits scraping, so these records are tagged unlicensed_scrape_legacy:
 * kept so existing product numbers stay explainable, never extended, to be replaced by a
 * licensed source.
 */
export function fromLinkedInLegacy(rec: Record<string, unknown>, batchId: string): SourcePosting | null {
  const url = String(rec.jobUrl ?? rec.url ?? "");
  const id = linkedinJobId(url);
  if (!id) return null;
  return {
    source: "linkedin_legacy",
    source_record_id: id,
    batch_id: batchId,
    licence: "unlicensed_scrape_legacy",
    url: canonicalLinkedInUrl(url, id),
    title: String(rec.position ?? ""),
    company: String(rec.company ?? ""),
    location_text: String(rec.location ?? ""),
    posted_at_raw: rec.date ? String(rec.date) : null,
    retrieved_at: String(rec.retrieved_at ?? ""),
    description: String(rec.description ?? ""),
    text_completeness: "full",
    salary: rec.salary && rec.salary !== "Not specified" ? { text: String(rec.salary) } : undefined,
    query: rec.query ? String(rec.query) : undefined,
    query_family_hint: rec.role_hint ? String(rec.role_hint) : undefined,
    raw_sha256: hash(rec),
  };
}

export function fromAdzuna(job: AdzunaJob, batchId: string, retrievedAt: string, usage: AdzunaUsage, query?: { what?: string; family?: string }): SourcePosting {
  const predicted = job.salary_is_predicted === "1" || job.salary_is_predicted === 1;
  return {
    source: "adzuna",
    source_record_id: job.id,
    batch_id: batchId,
    licence: `adzuna_${usage}`,
    url: job.redirect_url ?? null,
    title: job.title,
    company: job.company?.display_name ?? "",
    location_text: job.location?.display_name ?? "",
    location_area: job.location?.area,
    posted_at_raw: job.created,
    retrieved_at: retrievedAt,
    description: job.description,
    text_completeness: "snippet",
    salary: job.salary_min || job.salary_max ? { min: job.salary_min, max: job.salary_max, predicted, currency: "INR" } : undefined,
    contract_time: job.contract_time,
    contract_type: job.contract_type,
    query: query?.what,
    query_family_hint: query?.family,
    raw_sha256: hash(job),
  };
}
