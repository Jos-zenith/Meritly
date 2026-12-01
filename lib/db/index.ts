/**
 * Viewer + repository resolution for server components and route handlers.
 *
 * Identity comes ONLY from the verified server session (Supabase auth cookie, or the local-mode
 * httpOnly session cookie); never from a request body or URL.
 */
import "server-only";
import { cookies } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { setLlmStore } from "@/lib/llm/store";
import { LocalLlmStore, LocalRepo } from "./local";
import { OpsStore, Repo, supabaseConfigured } from "./repo";
import { ownerScoped } from "./scoped";
import { SupabaseLlmStore, SupabaseOps, SupabaseRepo } from "./supabase";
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

let localSingleton: LocalRepo | null = null;
/** Lazy: the local store refuses to start in production, so it must not be built at import time. */
const local = () => (localSingleton ??= new LocalRepo());

let llmInstalled = false;
function installLlmStore() {
  if (llmInstalled) return;
  llmInstalled = true;
  if (supabaseConfigured() && process.env.SUPABASE_SERVICE_ROLE_KEY) setLlmStore(new SupabaseLlmStore(supabaseAdmin()));
  else setLlmStore(new LocalLlmStore());
}
installLlmStore();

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getViewer(): Promise<Viewer> {
  const c = await cookies();
  const backend = supabaseConfigured() ? "supabase" : "local";
  if (c.get(DEMO_COOKIE)?.value === "1") return { userId: DEMO_USER_ID, readOnly: true, demo: true, email: null, backend };
  if (backend === "supabase") {
    const sb = await supabaseServer();
    const { data } = await sb.auth.getUser();
    return { userId: data.user?.id ?? null, readOnly: false, demo: false, email: data.user?.email ?? null, backend };
  }
  const uid = c.get(UID_COOKIE)?.value ?? null;
  // Local mode: the demo persona can only be viewed read-only (never adopted by setting the cookie).
  if (!uid || !UUID.test(uid) || uid === DEMO_USER_ID) return { userId: null, readOnly: true, demo: false, email: null, backend };
  return { userId: uid, readOnly: false, demo: false, email: null, backend };
}

/** Repo scoped to the viewer: own rows only, writes bound to the verified session user. */
export async function repoFor(v: Viewer): Promise<Repo> {
  if (v.backend === "local") return ownerScoped(local(), v.userId, v.readOnly);
  if (v.demo) return ownerScoped(new SupabaseRepo(supabaseAdmin(), null, null), v.userId, true);
  const write = process.env.SUPABASE_SERVICE_ROLE_KEY ? supabaseAdmin() : null;
  return ownerScoped(new SupabaseRepo(await supabaseServer(), write, v.userId), v.userId, v.readOnly || !write);
}

/**
 * ELEVATED, cross-user repository. Allowed call sites (audited in docs/backend/SECURITY.md):
 * seed script, public passport (after consent/token checks), grading retry worker, local-mode
 * session restore. Never pass its results to a client without filtering.
 */
export function adminRepo(): Repo {
  return supabaseConfigured() ? new SupabaseRepo(supabaseAdmin(), supabaseAdmin(), "service") : local();
}

/** Server-only records: payment events, payments, entitlement writes, jobs. */
export function opsStore(): OpsStore {
  return supabaseConfigured() ? new SupabaseOps(supabaseAdmin()) : local();
}
