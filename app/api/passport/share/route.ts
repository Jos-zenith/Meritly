import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";
import { createShare, publicShare, revokeShare } from "@/lib/services/passport";

export const runtime = "nodejs";

/** GET /api/passport/share -> { shares } (own links; never the token or its hash) */
export const GET = handler(null, async ({ viewer, repo }) => {
  await requireProfile(repo, viewer);
  return ok({ shares: (await repo.listShares(viewer.userId!)).map(publicShare) });
}, { op: "passport.share.list" });

/** POST /api/passport/share { label?, expiresInDays? } -> { share, path } (the token is shown once) */
export const POST = handler(z.object({ label: z.string().max(80).nullable().optional(), expiresInDays: z.number().int().min(1).max(365).nullable().optional() }), async ({ body, viewer, repo }) => {
  const profile = await requireProfile(repo, viewer);
  const r = await createShare(repo, profile, body);
  return ok({ share: r.share, path: r.path }, 201);
}, { op: "passport.share.create", rateLimit: { limit: 10 } });

/** DELETE /api/passport/share { shareId, reason? } -> { share } (idempotent) */
export const DELETE = handler(z.object({ shareId: z.string().uuid(), reason: z.string().max(200).optional() }), async ({ body, viewer, repo }) => {
  await requireProfile(repo, viewer);
  return ok({ share: await revokeShare(repo, viewer.userId!, body.shareId, body.reason ?? "revoked by owner") });
}, { op: "passport.share.revoke" });
