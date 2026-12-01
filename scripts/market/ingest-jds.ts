/**
 * Ingest: data/jd/raw/{linkedin,apify,manual}-*.jsonl -> normalise -> dedupe ->
 * fresher-level filter -> role classification -> data/jd/raw/ingested.jsonl
 * (still contains JD text, so it stays in the gitignored raw folder).
 */
import "../lib/env";
import fs from "node:fs";
import path from "node:path";
import { fromLinkedIn } from "@/lib/market/adapters/linkedin";
import { fromManual } from "@/lib/market/adapters/manual";
import { fromApify } from "@/lib/market/adapters/apify";
import { classifyRole, dedupe, isFresherLevel } from "@/lib/market/normalise";
import type { RawPosting } from "@/lib/market/types";

const RAW = path.join(process.cwd(), "data", "jd", "raw");

function main() {
  if (!fs.existsSync(RAW)) {
    console.log("[ingest] no data/jd/raw folder: nothing to ingest (the committed jd_structured.jsonl snapshot is used as-is).");
    return;
  }
  const files = fs.readdirSync(RAW).filter((f) => /^(linkedin|apify|manual)-.*\.jsonl$/.test(f)).sort();
  const all: RawPosting[] = [];
  let bad = 0;
  for (const f of files) {
    const adapter = f.startsWith("linkedin") ? fromLinkedIn : f.startsWith("apify") ? fromApify : fromManual;
    for (const line of fs.readFileSync(path.join(RAW, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      const p = adapter(JSON.parse(line));
      if (p) all.push(p);
      else bad++;
    }
  }
  const { kept, dropped } = dedupe(all);
  const out: (RawPosting & { role: string })[] = [];
  const filtered: Record<string, number> = {};
  for (const p of kept) {
    const f = isFresherLevel(p);
    if (!f.ok) { filtered[f.reason!.replace(/\d+/, "N")] = (filtered[f.reason!.replace(/\d+/, "N")] ?? 0) + 1; continue; }
    out.push({ ...p, role: classifyRole(p.title, p.role_hint) });
  }
  fs.writeFileSync(path.join(RAW, "ingested.jsonl"), out.map((p) => JSON.stringify(p)).join("\n") + "\n");
  const byRole: Record<string, number> = {};
  for (const p of out) byRole[p.role] = (byRole[p.role] ?? 0) + 1;
  console.log(`[ingest] files: ${files.join(", ")}`);
  console.log(`[ingest] read ${all.length} postings (${bad} unparseable), dropped ${dropped.length} duplicates (${dropped.filter((d) => d.reason === "near-duplicate").length} near-duplicates)`);
  console.log(`[ingest] filtered not-fresher-level:`, filtered);
  console.log(`[ingest] kept ${out.length} by role:`, byRole);
}

main();
