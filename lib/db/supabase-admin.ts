import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { MarketSnapshot } from "@/lib/market/snapshot";
import type { StructuredJD } from "@/lib/market/types";

let admin: SupabaseClient | null = null;

/** Service-role client. Server only; never import from client components. */
export function supabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL are required for this operation");
  return (admin ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
}

export async function pushMarketToSupabase(jds: StructuredJD[], snaps: MarketSnapshot[]) {
  const db = supabaseAdmin();
  const rows = jds.map((j) => ({
    id: j.id, source: j.source, url: j.url, title: j.title, company: j.company, location: j.location,
    posted_at: j.posted_at, retrieved_at: j.retrieved_at, role: j.role, excerpt: j.excerpt.slice(0, 200),
    extraction: { ...j.extraction, mapped: j.mapped, method: j.extraction_method, model: j.extraction_model }, status: j.status,
  }));
  for (let i = 0; i < rows.length; i += 200) {
    const r = await db.from("jds").upsert(rows.slice(i, i + 200));
    if (r.error) throw new Error(r.error.message);
  }
  const r = await db.from("market_snapshots").upsert(snaps.map((s) => ({ id: s.id, role: s.role, built_at: s.built_at, weights: s.weights, jd_ids: s.jd_ids })));
  if (r.error) throw new Error(r.error.message);
}
