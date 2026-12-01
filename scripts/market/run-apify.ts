/**
 * Runs the Apify LinkedIn job-scraper actor with scripts/market/apify-input.json and saves
 * its dataset to data/jd/raw/apify-<date>.jsonl (gitignored), stamped with retrieved_at.
 *
 * Secrets come from .env.local, never from the input file (the repo is public):
 *   APIFY_TOKEN=...            your Apify API token
 *   APIFY_ACTOR_ID=user~actor  the actor's ID from its Apify console page
 *
 *   pnpm scrape:apify                      start a run, wait for it, download the dataset
 *   pnpm scrape:apify -- --dataset <id>    download an existing run's dataset (no new run, no cost)
 * Then: pnpm market
 */
import "../lib/env";
import fs from "node:fs";
import path from "node:path";

const API = "https://api.apify.com/v2";
const token = process.env.APIFY_TOKEN;
const actor = process.env.APIFY_ACTOR_ID;
const auth = { Authorization: `Bearer ${token}` };
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { ...auth, "content-type": "application/json", ...(init?.headers ?? {}) } });
  if (!r.ok) throw new Error(`Apify ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json() as Promise<T>;
}

async function downloadDataset(datasetId: string): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await api<Record<string, unknown>[]>(`${API}/datasets/${datasetId}/items?clean=true&format=json&offset=${offset}&limit=1000`);
    items.push(...page);
    if (page.length < 1000) break;
  }
  return items;
}

async function main() {
  // LinkedIn's user agreement prohibits scraping. Kept only to document how the legacy
  // 29 Nov 2026 batch was collected; new market data comes from licensed sources (pnpm intel:refresh).
  if (process.env.MERITLY_ALLOW_LEGACY_SCRAPE !== "1") {
    console.error("[scrape] disabled: scraping LinkedIn breaches its terms. Use `pnpm intel:refresh` (licensed sources). Set MERITLY_ALLOW_LEGACY_SCRAPE=1 only with written permission.");
    process.exit(1);
  }
  if (!token) throw new Error("Set APIFY_TOKEN in .env.local (not in apify-input.json: the repo is public).");
  const di = process.argv.indexOf("--dataset");
  let datasetId = di > 0 ? process.argv[di + 1] : undefined;

  if (!datasetId) {
    if (!actor) throw new Error("Set APIFY_ACTOR_ID in .env.local (e.g. username~linkedin-jobs-scraper, shown on the actor's Apify page).");
    const input = JSON.parse(fs.readFileSync(path.join(process.cwd(), "scripts", "market", "apify-input.json"), "utf8"));
    const run = (await api<{ data: { id: string; defaultDatasetId: string } }>(`${API}/acts/${encodeURIComponent(actor)}/runs`, { method: "POST", body: JSON.stringify(input) })).data;
    console.log(`[apify] started run ${run.id}`);
    for (;;) {
      await delay(15_000);
      const s = (await api<{ data: { status: string } }>(`${API}/actor-runs/${run.id}`)).data.status;
      console.log(`[apify] status: ${s}`);
      if (s === "SUCCEEDED") break;
      if (["FAILED", "ABORTED", "TIMED-OUT"].includes(s)) throw new Error(`Run ${run.id} ended with ${s}. Check the run log in the Apify console.`);
    }
    datasetId = run.defaultDatasetId;
  }

  const items = await downloadDataset(datasetId);
  const retrieved_at = new Date().toISOString();
  const outDir = path.join(process.cwd(), "data", "jd", "raw");
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `apify-${retrieved_at.slice(0, 10)}-${datasetId}.jsonl`);
  fs.writeFileSync(out, items.map((it) => JSON.stringify({ ...it, retrieved_at: it.retrieved_at ?? retrieved_at })).join("\n") + "\n");
  console.log(`[apify] saved ${items.length} items from dataset ${datasetId} -> ${path.relative(process.cwd(), out)}`);
  if (items[0]) console.log(`[apify] fields in first item: ${Object.keys(items[0]).join(", ")}`);
  console.log("[apify] next: pnpm market");
}

main().catch((e) => { console.error(`[apify] ${(e as Error).message}`); process.exit(1); });
