/**
 * Viewer + repository resolution for server components and route handlers.
 */
import "server-only";
import { cookies } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { setLlmStore } from "@/lib/llm/store";
import { LocalLlmStore, LocalRepo } from "./local";
import { Repo, supabaseConfigured } from "./repo";
import { SupabaseLlmStore, SupabaseRepo } from "./supabase";
import { supabaseAdmin } from "./supabase-admin";

export const DEMO_USER_ID = "7a1e5f00-0000-4000-8000-0000000000a1";
export const DEMO_HANDLE = "priya";
export const UID_COOKIE = "pp_uid";
export const DEMO_COOKIE = "pp_demo";

export interface Viewer {
  userId: string | null;
  /** viewing the demo persona: every write is refused */
  readOnly: boolean;
  demo: boolean;
  email: string | null;
  backend: "supabase" | "local";
}

// Install the LLM cache/log store once per server process.
if (supabaseConfigured() && process.env.SUPABASE_SERVICE_ROLE_KEY) setLlmStore(new SupabaseLlmStore(supabaseAdmin()));
else setLlmStore(new LocalLlmStore());

export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (cs: { name: string; value: string; options: CookieOptions }[]) => {
        try { for (const c of cs) store.set(c.name, c.value, c.options); } catch { /* called from a server component: middleware refreshes */ }
      },
    },
  });
}

export async function getViewer(): Promise<Viewer> {
  const c = await cookies();
  const backend = supabaseConfigured() ? "supabase" : "local";
  if (c.get(DEMO_COOKIE)?.value === "1") return { userId: DEMO_USER_ID, readOnly: true, demo: true, email: null, backend };
  if (backend === "supabase") {
    const sb = await supabaseServer();
    const { data } = await sb.auth.getUser();
    return { userId: data.user?.id ?? null, readOnly: false, demo: false, email: data.user?.email ?? null, backend };
  }
  return { userId: c.get(UID_COOKIE)?.value ?? null, readOnly: false, demo: false, email: null, backend };
}

const local = new LocalRepo();

/** Repo scoped to the viewer: RLS client for real users, service role only for the read-only demo. */
export async function repoFor(v: Viewer): Promise<Repo> {
  if (v.backend === "local") return local;
  if (v.demo) return new SupabaseRepo(supabaseAdmin());
  return new SupabaseRepo(await supabaseServer());
}

/** Service-level repo (seed script, public passport after the consent check). */
export function adminRepo(): Repo {
  return supabaseConfigured() ? new SupabaseRepo(supabaseAdmin()) : local;
}
