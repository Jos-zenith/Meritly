/**
 * Duplicate detection. Duplicates are kept as records (status "duplicate",
 * duplicate_of = canonical id) so the decision can be inspected and reversed;
 * only canonical records count in aggregates, so posting counts are unique postings.
 *
 *   1. same source + source_record_id seen again (another batch): merged into one record,
 *      batch_ids accumulate (a re-observation, not a second posting)
 *   2. near-duplicate text: Jaccard >= 0.85 on 5-word shingles of title + company + description
 *      (reposts, agency copies)
 *   3. cross-source: same normalised company and title, same city (or both unknown), posted within
 *      14 days. Needed because a 500-character snippet never reaches the text threshold
 *      against the full description of the same job.
 * The canonical record is the earliest retrieved, preferring full text over snippets.
 */
import { jaccard, shingles, NEAR_DUP_THRESHOLD } from "@/lib/market/normalise";
import type { Cleaned } from "./validate";

export interface DedupeResult { canonical: Cleaned[]; duplicates: { item: Cleaned; of: string; reason: string }[]; merged: number }

const titleNorm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();

export function dedupe(items: Cleaned[]): DedupeResult {
  const byKey = new Map<string, Cleaned>();
  let merged = 0;
  for (const it of [...items].sort((a, b) => a.base.retrieved_at.localeCompare(b.base.retrieved_at) || a.base.id.localeCompare(b.base.id))) {
    const k = it.base.id;
    const prev = byKey.get(k);
    if (prev) {
      prev.base.batch_ids = [...new Set([...prev.base.batch_ids, ...it.base.batch_ids])].sort();
      merged++;
    } else byKey.set(k, { ...it, base: { ...it.base, batch_ids: [...it.base.batch_ids] } });
  }
  const ordered = [...byKey.values()].sort((a, b) =>
    (a.base.text.completeness === "full" ? 0 : 1) - (b.base.text.completeness === "full" ? 0 : 1) || a.base.retrieved_at.localeCompare(b.base.retrieved_at) || a.base.id.localeCompare(b.base.id));
  const canonical: Cleaned[] = [];
  const sigs: Set<string>[] = [];
  const duplicates: DedupeResult["duplicates"] = [];
  for (const it of ordered) {
    if (it.base.status === "rejected") { canonical.push(it); sigs.push(new Set()); continue; }
    const sig = shingles(`${it.base.title} ${it.base.company} ${it.text}`);
    let hit = -1, reason = "";
    for (let i = 0; i < canonical.length; i++) {
      const c = canonical[i];
      if (c.base.status === "rejected") continue;
      if (jaccard(sigs[i], sig) >= NEAR_DUP_THRESHOLD) { hit = i; reason = "near-duplicate text (Jaccard >= 0.85)"; break; }
      if (c.base.source !== it.base.source && c.base.company_norm && c.base.company_norm === it.base.company_norm && titleNorm(c.base.title) === titleNorm(it.base.title)
        && c.base.location.city === it.base.location.city && c.base.posted_at && it.base.posted_at
        && Math.abs(new Date(c.base.posted_at).getTime() - new Date(it.base.posted_at).getTime()) <= 14 * 86_400_000) { hit = i; reason = "cross-source: same company, title, city, posted within 14 days"; break; }
    }
    if (hit >= 0) duplicates.push({ item: it, of: canonical[hit].base.id, reason });
    else { canonical.push(it); sigs.push(sig); }
  }
  return { canonical, duplicates, merged };
}
