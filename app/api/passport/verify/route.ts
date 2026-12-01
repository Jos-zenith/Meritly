import { NextResponse } from "next/server";
import { adminRepo } from "@/lib/db";
import { resolveShare } from "@/lib/services/passport";
import { studentEvidence } from "@/lib/evidence/service";
import { isRole } from "@/lib/services/state";
import { allow } from "@/lib/obs/ratelimit";
import { log } from "@/lib/obs/log";

export const runtime = "nodejs";

const CLAIM = /^[0-9a-f]{20}$/;

/**
 * GET /api/passport/verify?claim=<id>&handle=<handle>   (public passport)
 * GET /api/passport/verify?claim=<id>&token=<share token> (private link)
 *
 * Recomputes the student's claims on the server from the current ledger, lifecycle events and rule
 * versions. "valid" only if the claim id is among the CURRENT claims: revoked, superseded or changed
 * evidence makes an old claim id stop verifying. Private passports answer exactly like unknown ones
 * (no existence leak). The response contains what was assessed and when, never submissions or
 * hidden material.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const claim = url.searchParams.get("claim") ?? "";
  const handle = url.searchParams.get("handle");
  const token = url.searchParams.get("token");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!allow(`passport.verify:${ip}`, 60)) return NextResponse.json({ ok: false, code: "rate_limited" }, { status: 429 });
  const notFound = () => NextResponse.json({ ok: true, status: "not_verified", checked_at: new Date().toISOString(), meaning: "No current claim with this id on a shared passport. It may never have existed, the passport may not be shared, or the evidence behind it may have changed or been withdrawn." }, { status: 404 });
  if (!CLAIM.test(claim) || (!handle && !token)) return notFound();
  const admin = adminRepo();
  let profile = null;
  if (token) { const r = await resolveShare(admin, token); profile = r.status === "ok" ? r.profile : null; }
  else if (handle) { const p = await admin.getProfileByHandle(handle); profile = p && p.passport_public ? p : null; }
  if (!profile) return notFound();
  const ev = await studentEvidence(admin, profile, isRole(profile.target_role) ? profile.target_role : "data_analyst");
  const c = ev.claims.find((x) => x.claim_id === claim);
  log("info", { op: "passport.verify", status: c ? "valid" : "not_verified", entity: `profile:${profile.id}` });
  if (!c) return notFound();
  return NextResponse.json({
    ok: true, status: "valid", checked_at: new Date().toISOString(),
    holder: { handle: profile.handle, display_name: profile.display_name },
    claim: { competency: c.competency, label: c.label, level: c.level, level_name: c.level_name, meaning: c.level_meaning, behaviour: c.behaviour, confidence: c.confidence, verification: c.verification, evidence: c.evidence, limitations: c.limitations, basis: c.issued_basis },
    note: "Valid means: the evidence listed is currently accepted under the rule versions shown. It is evidence of a specific competency, not a hiring guarantee, and does not verify identity.",
  });
}
