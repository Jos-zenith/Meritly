/**
 * Thin runner around the existing `linkedin-jobs-api` scraper. It does NOT
 * reimplement scraping: it calls the package and writes its native output,
 * plus `retrieved_at` and the query that produced it, to
 * data/jd/raw/linkedin-<date>.jsonl (gitignored).
 *
 * Throttling: the package already waits 2-3 s between result pages and
 * 1-1.5 s between description fetches, with exponential backoff on 429.
 * We add a 30 s pause between queries and keep limits small.
 *
 * Usage: pnpm scrape            (all roles)
 *        pnpm scrape data_analyst
 */
import fs from "node:fs";
import path from "node:path";
import linkedIn from "linkedin-jobs-api";

type Q = { roleHint: string; keyword: string; limit: number };

const QUERIES: Q[] = [
  { roleHint: "data_analyst", keyword: "data analyst", limit: 45 },
  { roleHint: "data_analyst", keyword: "junior data analyst", limit: 20 },
  { roleHint: "data_analyst", keyword: "business analyst SQL", limit: 15 },
  { roleHint: "backend_dev", keyword: "backend developer", limit: 30 },
  { roleHint: "ml_engineer", keyword: "machine learning engineer", limit: 30 },
  { roleHint: "frontend_fullstack", keyword: "full stack developer", limit: 20 },
  { roleHint: "frontend_fullstack", keyword: "frontend developer", limit: 15 },
];

/** Second round (pnpm scrape -- --round 2): fresher-focused titles, since many entry-level results carry senior titles. */
const QUERIES_ROUND2: Q[] = [
  { roleHint: "data_analyst", keyword: "data analyst fresher", limit: 30 },
  { roleHint: "data_analyst", keyword: "associate data analyst", limit: 25 },
  { roleHint: "data_analyst", keyword: "MIS analyst", limit: 15 },
  { roleHint: "backend_dev", keyword: "java developer fresher", limit: 20 },
  { roleHint: "backend_dev", keyword: "node js developer", limit: 15 },
  { roleHint: "ml_engineer", keyword: "AI ML engineer fresher", limit: 25 },
  { roleHint: "ml_engineer", keyword: "junior data scientist", limit: 15 },
  { roleHint: "frontend_fullstack", keyword: "react developer", limit: 15 },
];

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // LinkedIn's user agreement prohibits scraping. Kept only to document how the legacy
  // 29 Nov 2026 batch was collected; new market data comes from licensed sources (pnpm intel:refresh).
  if (process.env.MERITLY_ALLOW_LEGACY_SCRAPE !== "1") {
    console.error("[scrape] disabled: scraping LinkedIn breaches its terms. Use `pnpm intel:refresh` (licensed sources). Set MERITLY_ALLOW_LEGACY_SCRAPE=1 only with written permission.");
    process.exit(1);
  }
  const round2 = process.argv.includes("--round") && process.argv[process.argv.indexOf("--round") + 1] === "2";
  const only = process.argv.slice(2).find((a) => !a.startsWith("--") && a !== "2");
  const base = round2 ? QUERIES_ROUND2 : QUERIES;
  const queries = only ? base.filter((q) => q.roleHint === only) : base;
  const outDir = path.join(process.cwd(), "data", "jd", "raw");
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  const outFile = path.join(outDir, `linkedin-${stamp}.jsonl`);
  const out = fs.createWriteStream(outFile, { flags: "a" });
  let total = 0;

  for (const [i, q] of queries.entries()) {
    if (i > 0) await delay(30_000);
    console.log(`\n[scrape] ${q.keyword} (limit ${q.limit})`);
    try {
      const jobs = (await linkedIn.query({
        keyword: q.keyword,
        location: "India",
        dateSincePosted: "past month",
        experienceLevel: "entry level",
        limit: String(q.limit),
        sortBy: "recent",
        includeDescriptions: true,
      })) as Record<string, unknown>[];
      const retrieved_at = new Date().toISOString();
      let kept = 0;
      for (const j of jobs) {
        if (!j.description || String(j.description).length < 200) continue;
        out.write(JSON.stringify({ ...j, retrieved_at, query: q.keyword, role_hint: q.roleHint }) + "\n");
        kept++;
      }
      total += kept;
      console.log(`[scrape] kept ${kept}/${jobs.length} with descriptions`);
    } catch (e) {
      console.error(`[scrape] query failed: ${(e as Error).message}`);
    }
  }
  out.end();
  console.log(`\n[scrape] wrote ${total} postings to ${outFile}`);
}

main();
