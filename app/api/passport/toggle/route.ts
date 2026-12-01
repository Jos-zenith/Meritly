import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";

export const runtime = "nodejs";

/**
 * POST /api/passport/toggle { public } -> { public, handle }
 * Consent switch: while off, the handle URL and every share link are denied.
 */
export const POST = handler(z.object({ public: z.boolean() }), async ({ body, viewer, repo }) => {
  const p = await requireProfile(repo, viewer);
  await repo.upsertProfile({ ...p, passport_public: body.public });
  if (p.passport_public !== body.public) await repo.logPassportEvent(p.id, body.public ? "public_enabled" : "public_disabled", null);
  return ok({ public: body.public, handle: p.handle });
}, { op: "passport.toggle" });
