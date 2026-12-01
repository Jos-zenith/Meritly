import { cookies } from "next/headers";
import { z } from "zod/v4";
import { handler, ok } from "@/lib/api";
import { DEMO_COOKIE, supabaseServer, UID_COOKIE } from "@/lib/db";
import { supabaseConfigured } from "@/lib/db/repo";
import { supabaseAdmin } from "@/lib/db/supabase-admin";
import { log } from "@/lib/obs/log";

export const runtime = "nodejs";

/**
 * POST /api/me/erase { confirm: "DELETE MY DATA" } -> { erased: counts }
 * Deletes the profile, submissions, evidence, attempts, vivas, roadmaps, share links and LLM call
 * logs in one transaction (erase_user); payment records are kept for accounting with the user link
 * removed. Then deletes the auth account and signs out. Irreversible.
 */
export const POST = handler(z.object({ confirm: z.literal("DELETE MY DATA") }), async ({ viewer, repo, requestId }) => {
  const uid = viewer.userId!;
  const counts = await repo.eraseUser(uid);
  if (supabaseConfigured()) {
    await (await supabaseServer()).auth.signOut();
    const r = await supabaseAdmin().auth.admin.deleteUser(uid);
    if (r.error) log("error", { op: "me.erase.auth_user", request_id: requestId, actor: uid, error: r.error.message });
  }
  const c = await cookies();
  c.delete(UID_COOKIE);
  c.delete(DEMO_COOKIE);
  log("info", { op: "me.erase", request_id: requestId, status: "erased", ...counts });
  return ok({ erased: counts });
}, { op: "me.erase", rateLimit: { limit: 3 } });
