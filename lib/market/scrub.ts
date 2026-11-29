/**
 * PII scrub (4.2). Applied to every string that is committed or displayed from a JD:
 * emails, phone numbers, profile URLs, and recruiter/poster names in common phrasings.
 */

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// +91 98765 43210, 098765-43210, (022) 2345 6789, 9876543210, +1 (415) 555-0100
const PHONE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?)?\d{3,5}[\s.-]?\d{3,5}(?:[\s.-]?\d{2,4})?/g;
const PROFILE_URL = /\b(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:linkedin\.com\/(?:in|pub|profile)\/[^\s)]+|wa\.me\/\d+|t\.me\/[^\s)]+|instagram\.com\/[^\s)]+|facebook\.com\/[^\s)]+)/gi;
const NAME = "[A-Z][a-z]+(?:\\s+[A-Z][a-z.]+){0,2}";
const PERSON_CUES = new RegExp(
  `\\b(?:recruiter|hr|talent acquisition|hiring manager|contact person|contact|posted by|reach out to|write to|connect with|regards|thanks(?: and regards)?|spoc)\\s*[:\\-–,]?\\s*(?:mr\\.?|ms\\.?|mrs\\.?|dr\\.?)?\\s*${NAME}`,
  "gi",
);

function scrubPhones(s: string): string {
  return s.replace(PHONE, (m) => {
    const digits = m.replace(/\D/g, "");
    // Leave years, salaries and small numbers alone: only 10-13 digit runs are phone numbers.
    return digits.length >= 10 && digits.length <= 13 ? "[phone removed]" : m;
  });
}

export function scrubPII(s: string): string {
  if (!s) return s;
  return scrubPhones(
    s.replace(EMAIL, "[email removed]")
      .replace(PROFILE_URL, "[profile link removed]")
      .replace(PERSON_CUES, (m) => m.replace(new RegExp(`${NAME}$`), "[name removed]")),
  );
}

/** Canonical public job URL without tracking parameters. */
export function canonicalLinkedInUrl(url: string, id: string): string {
  try {
    const u = new URL(url);
    return `https://${u.hostname.replace(/^[a-z]{2}\./, "www.")}/jobs/view/${id}`;
  } catch {
    return `https://www.linkedin.com/jobs/view/${id}`;
  }
}

export function excerptOf(text: string, max = 200): string {
  const clean = scrubPII(text.replace(/\s+/g, " ").trim());
  return clean.length <= max ? clean : clean.slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
}
