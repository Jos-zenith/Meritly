import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";

export const runtime = "nodejs";

/** Consent toggle: the public passport stays hidden until this is on. */
export const POST = handler(z.object({ public: z.boolean() }), async ({ body, viewer, repo }) => {
  const p = await requireProfile(repo, viewer);
  await repo.upsertProfile({ ...p, passport_public: body.public });
  return ok({ public: body.public, handle: p.handle });
});
