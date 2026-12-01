/**
 * Validation and cleaning. Nothing is silently discarded: an unusable posting
 * becomes status "rejected" with a reason; a usable one with problems keeps
 * quality_flags that the data-quality report counts.
 */
import { excerptOf, scrubPII } from "@/lib/market/scrub";
import { isSalaryLine } from "@/lib/market/rule-extract";
import type { PostingRecord, SourcePosting } from "./types";

const CITIES: [string, RegExp, string][] = [
  ["Bengaluru", /\b(bengaluru|bangalore)\b/i, "Karnataka"],
  ["Mumbai", /\b(mumbai|bombay|navi mumbai|thane)\b/i, "Maharashtra"],
  ["Pune", /\bpune\b/i, "Maharashtra"],
  ["Hyderabad", /\b(hyderabad|secunderabad)\b/i, "Telangana"],
  ["Chennai", /\b(chennai|madras)\b/i, "Tamil Nadu"],
  ["Delhi", /\b(new delhi|delhi)\b/i, "Delhi"],
  ["Gurugram", /\b(gurugram|gurgaon)\b/i, "Haryana"],
  ["Noida", /\b(noida|greater noida)\b/i, "Uttar Pradesh"],
  ["Kolkata", /\b(kolkata|calcutta)\b/i, "West Bengal"],
  ["Ahmedabad", /\bahmedabad\b/i, "Gujarat"],
  ["Kochi", /\b(kochi|cochin)\b/i, "Kerala"],
  ["Thiruvananthapuram", /\b(thiruvananthapuram|trivandrum)\b/i, "Kerala"],
  ["Coimbatore", /\bcoimbatore\b/i, "Tamil Nadu"],
  ["Jaipur", /\bjaipur\b/i, "Rajasthan"],
  ["Chandigarh", /\b(chandigarh|mohali|panchkula)\b/i, "Chandigarh"],
  ["Indore", /\bindore\b/i, "Madhya Pradesh"],
  ["Bhubaneswar", /\bbhubaneswar\b/i, "Odisha"],
  ["Nagpur", /\bnagpur\b/i, "Maharashtra"],
  ["Mysuru", /\b(mysuru|mysore)\b/i, "Karnataka"],
  ["Vadodara", /\b(vadodara|baroda)\b/i, "Gujarat"],
  ["Lucknow", /\blucknow\b/i, "Uttar Pradesh"],
  ["Visakhapatnam", /\b(visakhapatnam|vizag)\b/i, "Andhra Pradesh"],
  ["Faridabad", /\bfaridabad\b/i, "Haryana"],
  ["Bhopal", /\bbhopal\b/i, "Madhya Pradesh"],
  ["Udupi", /\b(udupi|manipal)\b/i, "Karnataka"],
  ["Mangaluru", /\b(mangaluru|mangalore)\b/i, "Karnataka"],
];
const STATES = ["Andhra Pradesh", "Assam", "Bihar", "Chhattisgarh", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Odisha", "Punjab", "Rajasthan", "Tamil Nadu", "Telangana", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Chandigarh"];

export function normaliseLocation(text: string, area?: string[]): PostingRecord["location"] {
  const all = [text, ...(area ?? [])].join(", ");
  const remote = /\b(remote|work from home|wfh)\b/i.test(all);
  const city = CITIES.find(([, re]) => re.test(all));
  const state = city?.[2] ?? STATES.find((s) => new RegExp(`\\b${s}\\b`, "i").test(all)) ?? null;
  const country = /\bindia\b/i.test(all) || city || state ? "India" : area?.[0] ?? (/,/.test(text) ? text.split(",").pop()!.trim() || null : null);
  return { text: text.trim(), city: city?.[0] ?? null, state, country, remote };
}

export const companyNorm = (s: string) =>
  s.toLowerCase().replace(/&/g, " and ").replace(/\b(private|pvt|limited|ltd|llp|inc|corp(oration)?|technologies|technology|solutions|services|india|the)\b\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

/** ISO date (YYYY-MM-DD) or null; invalid when unparseable, before 2000, or after as_of + 1 day. */
export function parseDate(raw: string | null, asOf: string): { date: string | null; flag: string | null } {
  if (!raw) return { date: null, flag: "missing_posted_date" };
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return { date: null, flag: "invalid_posted_date" };
  if (d.getUTCFullYear() < 2000 || d.getTime() > new Date(asOf).getTime() + 86_400_000) return { date: null, flag: "invalid_posted_date" };
  return { date: d.toISOString().slice(0, 10), flag: null };
}

/** INR salary from text: "₹4,00,000 - ₹6,00,000/yr", "4-6 LPA", "₹25,000/month". Conservative: null when unclear. */
export function parseSalaryText(text: string): { min: number; max: number; period: "year" | "month" } | null {
  const t = text.replace(/,/g, "").toLowerCase();
  const lpa = t.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?(?: per annum| p\.?a\.?)?|lacs?)/);
  if (lpa) return { min: Number(lpa[1]) * 1e5, max: Number(lpa[2]) * 1e5, period: "year" };
  const one = t.match(/(\d+(?:\.\d+)?)\s*(?:lpa|lakhs? per annum)/);
  if (one) return { min: Number(one[1]) * 1e5, max: Number(one[1]) * 1e5, period: "year" };
  const rng = t.match(/(?:₹|rs\.?|inr)\s*(\d{4,8})(?:\.\d+)?\s*(?:-|to|–)\s*(?:₹|rs\.?|inr)?\s*(\d{4,8})(?:\.\d+)?\s*(?:\/|per\s*)?(yr|year|annum|month|mo)?/);
  if (rng) return { min: Number(rng[1]), max: Number(rng[2]), period: /mo|month/.test(rng[3] ?? "") ? "month" : "year" };
  return null;
}

export interface Cleaned {
  base: Omit<PostingRecord, "families" | "reference_matches" | "experience" | "skills" | "rejected_mentions" | "unmapped_terms" | "versions" | "duplicate_of" | "duplicate_reason">;
  text: string;
}

const PREFIX: Record<SourcePosting["source"], string> = { linkedin_legacy: "li", adzuna: "adz", manual: "mn" };

export function validateAndClean(s: SourcePosting, asOf: string): Cleaned {
  const flags: string[] = [];
  const text = (s.description ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const title = (s.title ?? "").replace(/\s+/g, " ").replace(/_/g, " ").trim();
  let rejection: string | null = null;
  if (!s.source_record_id) rejection = "missing source record id";
  else if (!title) rejection = "missing title";
  else if (!text) rejection = "missing description";
  else if (text.length < 40) rejection = `description too short (${text.length} chars)`;
  if (text && text.length < 300 && s.text_completeness === "full") flags.push("short_description");
  if (s.text_completeness === "snippet") flags.push("snippet_only");
  if (!s.company?.trim()) flags.push("missing_company");
  const location = normaliseLocation(s.location_text ?? "", s.location_area);
  if (!s.location_text?.trim() && !s.location_area?.length) flags.push("missing_location");
  else if (location.country && location.country !== "India") flags.push("non_india_location");
  else if (!location.city && !location.remote) flags.push("city_unresolved");
  const { date, flag } = parseDate(s.posted_at_raw, asOf);
  if (flag) flags.push(flag);
  if (date && (new Date(s.retrieved_at).getTime() - new Date(date).getTime()) / 86_400_000 > 60) flags.push("stale_posting_over_60_days");

  let salary: PostingRecord["salary"] = { min: null, max: null, currency: null, period: null, kind: "none", text: null };
  if (s.salary?.min || s.salary?.max) {
    salary = { min: s.salary.min ?? s.salary.max ?? null, max: s.salary.max ?? s.salary.min ?? null, currency: s.salary.currency ?? "INR", period: "year", kind: s.salary.predicted ? "predicted" : "advertised", text: null };
    if (salary.min && salary.max && salary.min > salary.max) { flags.push("salary_min_gt_max"); salary = { ...salary, min: salary.max, max: salary.min }; }
  } else {
    // Structured salary text, else a pay line inside the description (needs a pay keyword; benefits rejected).
    const salaryText = s.salary?.text ?? text.split("\n").map((l) => l.trim()).find(isSalaryLine) ?? null;
    if (salaryText) {
      const parsed = parseSalaryText(salaryText);
      salary = parsed ? { ...parsed, currency: "INR", kind: "advertised", text: scrubPII(salaryText).slice(0, 100) } : { ...salary, text: scrubPII(salaryText).slice(0, 100) };
      if (!parsed) flags.push("salary_unparsed");
    } else flags.push("missing_salary");
  }

  return {
    text,
    base: {
      id: `${PREFIX[s.source]}-${s.source_record_id}`,
      source: s.source,
      source_record_id: s.source_record_id,
      batch_ids: [s.batch_id],
      licence: s.licence,
      raw_sha256: s.raw_sha256,
      url: s.url,
      title,
      company: (s.company ?? "").trim(),
      company_norm: companyNorm(s.company ?? ""),
      location,
      posted_at: date,
      retrieved_at: s.retrieved_at,
      contract: { time: s.contract_time ?? null, type: s.contract_type ?? null },
      salary,
      text: { completeness: s.text_completeness, chars: text.length, excerpt: excerptOf(text) },
      status: rejection ? "rejected" : "valid",
      rejection_reason: rejection,
      quality_flags: flags.sort(),
    },
  };
}
