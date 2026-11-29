import "server-only";
import fs from "node:fs";
import path from "node:path";
import { PRICE_PER_MTOK } from "@/lib/llm/config";
import type { CallLogEntry } from "@/lib/llm/store";
import { supabaseConfigured } from "@/lib/db/repo";

export interface CallStat { call_type: string; model: string; calls: number; cache_hits: number; p50_ms: number; avg_in: number; avg_out: number; cost_per_call: number }

export function aggregate(entries: CallLogEntry[]): CallStat[] {
  const groups = new Map<string, CallLogEntry[]>();
  for (const e of entries) groups.set(`${e.call_type}|${e.model}`, [...(groups.get(`${e.call_type}|${e.model}`) ?? []), e]);
  return [...groups.values()].map((g) => {
    const live = g.filter((e) => !e.cache_hit);
    const lat = live.map((e) => e.latency_ms).sort((a, b) => a - b);
    const avgIn = live.length ? Math.round(live.reduce((s, e) => s + e.input_tokens, 0) / live.length) : 0;
    const avgOut = live.length ? Math.round(live.reduce((s, e) => s + e.output_tokens, 0) / live.length) : 0;
    const p = PRICE_PER_MTOK[g[0].model] ?? { in: 0, out: 0 };
    return { call_type: g[0].call_type, model: g[0].model, calls: g.length, cache_hits: g.length - live.length, p50_ms: lat[Math.floor(lat.length / 2)] ?? 0, avg_in: avgIn, avg_out: avgOut, cost_per_call: (avgIn * p.in + avgOut * p.out) / 1e6 };
  }).sort((a, b) => a.call_type.localeCompare(b.call_type));
}

export async function llmStats(): Promise<CallStat[]> {
  let entries: CallLogEntry[] = [];
  if (supabaseConfigured() && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const { supabaseAdmin } = await import("@/lib/db/supabase-admin");
    const r = await supabaseAdmin().from("llm_calls").select("*").order("at", { ascending: false }).limit(2000);
    entries = (r.data ?? []) as CallLogEntry[];
  } else {
    try {
      const db = JSON.parse(fs.readFileSync(path.join(process.cwd(), ".data", "db.json"), "utf8"));
      entries = db.llm_calls ?? [];
    } catch { /* none */ }
    try {
      entries = entries.concat(fs.readFileSync(path.join(process.cwd(), ".data", "llm-calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    } catch { /* none */ }
  }
  return aggregate(entries);
}
