/**
 * Build: data/jd/jd_structured.jsonl -> one market snapshot per role, appended to
 * data/market/snapshots.json (history kept, committed), plus a diff against the
 * previous snapshot. Upserts to Supabase too when configured.
 *
 *   pnpm graph                 build at the current time
 *   pnpm graph --as-of 2026-11-20 --only-before 2026-11-20
 *       (reproduce an earlier snapshot from JDs posted before that date, for a real diff)
 */
import "../lib/env";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import taxonomy from "@/data/taxonomy/skills.json";
import type { Taxonomy } from "@/lib/engine/graph";
import { buildSnapshot, diffSnapshots, MarketSnapshot } from "@/lib/market/snapshot";
import { ROLES, StructuredJD } from "@/lib/market/types";

const IN = path.join(process.cwd(), "data", "jd", "jd_structured.jsonl");
const OUT_DIR = path.join(process.cwd(), "data", "market");
const OUT = path.join(OUT_DIR, "snapshots.json");

function arg(name: string) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const asOf = arg("--as-of");
  const onlyBefore = arg("--only-before");
  const now = asOf ? new Date(`${asOf}T12:00:00Z`) : new Date();
  let jds = fs.readFileSync(IN, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as StructuredJD);
  if (onlyBefore) jds = jds.filter((j) => (j.posted_at ?? j.retrieved_at.slice(0, 10)) < onlyBefore);
  const history: MarketSnapshot[] = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : [];
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const built: MarketSnapshot[] = [];
  for (const role of ROLES) {
    const snap = buildSnapshot(role, jds, taxonomy as Taxonomy, now, crypto.randomUUID());
    const prev = history.filter((s) => s.role === role && s.built_at < snap.built_at).sort((a, b) => a.built_at.localeCompare(b.built_at)).pop();
    console.log(`\n[graph] ${role}: ${snap.jd_count} JDs (${snap.date_range?.from} → ${snap.date_range?.to}), methods ${JSON.stringify(snap.methods)}`);
    console.log("  top:", snap.weights.slice(0, 8).map((w) => `${w.label} ${w.weight} (${w.support})`).join(" · "));
    if (prev) {
      const d = diffSnapshots(prev, snap);
      console.log(`  diff vs ${prev.built_at.slice(0, 10)}: +${d.new_jds} JDs;`, d.changes.slice(0, 5).map((c) => `${c.label} ${c.before}→${c.after}`).join(", ") || "no weight moved ≥3");
    }
    built.push(snap);
  }
  const all = [...history, ...built].sort((a, b) => a.built_at.localeCompare(b.built_at));
  fs.writeFileSync(OUT, JSON.stringify(all, null, 1) + "\n");
  console.log(`\n[graph] wrote ${built.length} snapshots (history: ${all.length}) -> data/market/snapshots.json`);

  if (process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    const { pushMarketToSupabase } = await import("@/lib/db/supabase-admin");
    await pushMarketToSupabase(jds, built);
    console.log("[graph] upserted JDs and snapshots to Supabase");
  }
}

main();
