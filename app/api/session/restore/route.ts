import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod/v4";
import { adminRepo, DEMO_USER_ID, UID_COOKIE } from "@/lib/db";
import { supabaseConfigured } from "@/lib/db/repo";

export const runtime = "nodejs";

/** Local mode "re-login": restore a session from the recovery key shown on the profile page. */
export async function POST(req: Request) {
  if (supabaseConfigured()) return NextResponse.json({ ok: false, error: "Use the email sign-in link." }, { status: 400 });
  const parsed = z.object({ key: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success || parsed.data.key === DEMO_USER_ID) return NextResponse.json({ ok: false, error: "That recovery key is not valid." }, { status: 400 });
  const p = await adminRepo().getProfile(parsed.data.key);
  if (!p) return NextResponse.json({ ok: false, error: "No profile found for that key." }, { status: 404 });
  (await cookies()).set(UID_COOKIE, p.id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return NextResponse.json({ ok: true });
}
