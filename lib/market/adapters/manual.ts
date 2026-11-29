/**
 * Adapter for JDs pasted by hand or copied from career pages
 * (data/jd/raw/manual-*.jsonl, or the paste-a-JD panel at runtime).
 *
 * Accepted line shape: { title, company?, location?, url?, posted_at?, retrieved_at?, text }
 */
import crypto from "node:crypto";
import { RawPosting } from "../types";

export function fromManual(rec: Record<string, unknown>, now = new Date()): RawPosting | null {
  const text = String(rec.text ?? rec.description_text ?? "").trim();
  if (text.length < 80) return null;
  const id = String(rec.source_job_id ?? crypto.createHash("sha1").update(text).digest("hex").slice(0, 12));
  const parsed = RawPosting.safeParse({
    source: "manual",
    source_job_id: id,
    url: String(rec.url ?? ""),
    title: String(rec.title ?? "Pasted job description").trim(),
    company: String(rec.company ?? "").trim(),
    location: String(rec.location ?? "").trim(),
    posted_at: rec.posted_at ? String(rec.posted_at) : undefined,
    retrieved_at: String(rec.retrieved_at ?? now.toISOString()),
    description_text: text,
    role_hint: rec.role_hint ? String(rec.role_hint) : undefined,
  });
  return parsed.success ? parsed.data : null;
}
