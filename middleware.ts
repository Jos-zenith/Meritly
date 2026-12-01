/**
 * Session bootstrap. Local mode: an httpOnly random session cookie.
 * Supabase mode: refresh the auth session and sign in anonymously when there is none
 * (enable "Anonymous sign-ins" in the Supabase dashboard).
 */
import { NextRequest, NextResponse } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";

const YEAR = 60 * 60 * 24 * 365;

export async function middleware(req: NextRequest) {
  const res = NextResponse.next({ request: req });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anon) {
    if (!req.cookies.get("pp_uid")) {
      const id = crypto.randomUUID();
      req.cookies.set("pp_uid", id);
      const r = NextResponse.next({ request: req });
      r.cookies.set("pp_uid", id, { httpOnly: true, sameSite: "lax", secure: req.nextUrl.protocol === "https:", path: "/", maxAge: YEAR });
      return r;
    }
    return res;
  }

  let out = res;
  const sb = createServerClient(url, anon, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (cs: { name: string; value: string; options: CookieOptions }[]) => {
        for (const c of cs) req.cookies.set(c.name, c.value);
        out = NextResponse.next({ request: req });
        for (const c of cs) out.cookies.set(c.name, c.value, c.options);
      },
    },
  });
  const { data } = await sb.auth.getUser();
  if (!data.user && !req.nextUrl.pathname.startsWith("/auth")) await sb.auth.signInAnonymously();
  return out;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon|sql/|.*\\.(?:svg|png|jpg|wasm|js)$).*)"],
};
