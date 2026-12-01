import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { adminRepo, DEMO_COOKIE, DEMO_USER_ID } from "@/lib/db";

export const runtime = "nodejs";

/** "Try as Priya": a read-only view of the demo account that the real engine produced (pnpm seed). */
export async function POST(req: Request) {
  const p = await adminRepo().getProfile(DEMO_USER_ID);
  if (!p) return NextResponse.json({ ok: false, error: "The demo account has not been seeded yet. Run `pnpm seed`." }, { status: 404 });
  (await cookies()).set(DEMO_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: new URL(req.url).protocol === "https:", path: "/", maxAge: 60 * 60 * 4 });
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  (await cookies()).delete(DEMO_COOKIE);
  return NextResponse.json({ ok: true });
}
