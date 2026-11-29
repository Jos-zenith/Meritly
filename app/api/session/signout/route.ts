import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { DEMO_COOKIE, supabaseServer, UID_COOKIE } from "@/lib/db";
import { supabaseConfigured } from "@/lib/db/repo";

export const runtime = "nodejs";

export async function POST() {
  const c = await cookies();
  c.delete(DEMO_COOKIE);
  if (supabaseConfigured()) await (await supabaseServer()).auth.signOut();
  else c.delete(UID_COOKIE);
  return NextResponse.json({ ok: true });
}
