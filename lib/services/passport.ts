/**
 * Passport sharing.
 *
 *   consent   profiles.passport_public is the master switch: off -> every public view is denied
 *   links     random 192-bit tokens; only sha256(token) is stored; shown to the owner once
 *   expiry    optional; expired and revoked links are denied and the denial is logged
 *   audit     passport_events: share_created, share_revoked, viewed, denied_*, public_enabled/disabled
 *   privacy   public viewers never see raw submissions (answers, written text): only results
 */
import "server-only";
import crypto from "node:crypto";
import type { Repo } from "@/lib/db/repo";
import type { PassportShare, Profile } from "@/lib/db/types";
import { DomainError } from "@/lib/obs/log";

export const MAX_ACTIVE_SHARES = 20;
export const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const TOKEN = /^[A-Za-z0-9_-]{32}$/;

export async function createShare(repo: Repo, profile: Profile, opts: { label?: string | null; expiresInDays?: number | null }, now = new Date()) {
  if (!profile.passport_public) throw new DomainError("conflict", "passport_private", "Turn on passport sharing first; links only work while sharing is on.");
  const active = (await repo.listShares(profile.id)).filter((s) => !s.revoked_at && (!s.expires_at || s.expires_at > now.toISOString()));
  if (active.length >= MAX_ACTIVE_SHARES) throw new DomainError("conflict", "too_many_shares", `You already have ${MAX_ACTIVE_SHARES} active links. Revoke one first.`);
  const token = crypto.randomBytes(24).toString("base64url");
  const share = await repo.createShare({
    user_id: profile.id, token_hash: hashToken(token), label: opts.label?.trim().slice(0, 80) || null,
    expires_at: opts.expiresInDays ? new Date(now.getTime() + opts.expiresInDays * 86_400_000).toISOString() : null,
  });
  await repo.logPassportEvent(profile.id, "share_created", share.id);
  return { share: publicShare(share), token, path: `/p/${token}` };
}

export async function revokeShare(repo: Repo, userId: string, shareId: string, reason: string, now = new Date()) {
  const s = await repo.revokeShare(shareId, userId, reason.slice(0, 200) || "revoked by owner", now.toISOString());
  if (!s) throw new DomainError("not_found", "share_not_found", "Link not found.");
  await repo.logPassportEvent(userId, "share_revoked", s.id);
  return publicShare(s);
}

/** Never return the hash to clients. */
export const publicShare = ({ token_hash: _h, ...s }: PassportShare) => s;

export type ShareResolution =
  | { status: "ok"; profile: Profile; share: PassportShare }
  | { status: "not_found" | "revoked" | "expired" | "private" };

/** Public lookup with the ELEVATED repo, after which only results (never raw submissions) are shown. */
export async function resolveShare(admin: Repo, token: string, now = new Date()): Promise<ShareResolution> {
  if (!TOKEN.test(token)) return { status: "not_found" };
  const share = await admin.getShareByHash(hashToken(token));
  if (!share) return { status: "not_found" };
  if (share.revoked_at) { await admin.logPassportEvent(share.user_id, "denied_revoked", share.id); return { status: "revoked" }; }
  if (share.expires_at && share.expires_at <= now.toISOString()) { await admin.logPassportEvent(share.user_id, "denied_expired", share.id); return { status: "expired" }; }
  const profile = await admin.getProfile(share.user_id);
  if (!profile || !profile.passport_public) return { status: "private" };
  await admin.recordShareView(share.id, now.toISOString());
  await admin.logPassportEvent(share.user_id, "viewed", share.id);
  return { status: "ok", profile, share };
}
