import { NextResponse } from "next/server";
import { z } from "zod/v4";
import { supabaseServer } from "@/lib/db";
import { supabaseConfigured } from "@/lib/db/repo";

export const runtime = "nodejs";

/**
 * Supabase mode: upgrade the anonymous account by linking an email ("save my progress"),
 * or sign in on a new device with a magic link.
 */
export async function POST(req: Request) {
  if (!supabaseConfigured()) return NextResponse.json({ ok: false, error: "Email sign-in needs Supabase. In local mode, use your recovery key." }, { status: 400 });
  const parsed = z.object({ email: z.string().email(), mode: z.enum(["link", "signin"]) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Enter a valid email." }, { status: 400 });
  const sb = await supabaseServer();
  const origin = new URL(req.url).origin;
  const r = parsed.data.mode === "link"
    ? await sb.auth.updateUser({ email: parsed.data.email }, { emailRedirectTo: `${origin}/auth/callback` })
    : await sb.auth.signInWithOtp({ email: parsed.data.email, options: { emailRedirectTo: `${origin}/auth/callback`, shouldCreateUser: false } });
  if (r.error) return NextResponse.json({ ok: false, error: r.error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
