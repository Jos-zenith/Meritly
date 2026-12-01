import { headers } from "next/headers";
import { adminRepo, getViewer } from "@/lib/db";
import { PassportView } from "@/components/passport-view";
import { Notice } from "@/components/ui/kit";
import { resolveShare } from "@/lib/services/passport";
import { allow } from "@/lib/obs/ratelimit";
import { log } from "@/lib/obs/log";

export const dynamic = "force-dynamic";

const DENIED: Record<string, { title: string; body: string }> = {
  not_found: { title: "Link not found", body: "This passport link does not exist. Check that it was copied completely." },
  revoked: { title: "Link revoked", body: "The owner has revoked this passport link." },
  expired: { title: "Link expired", body: "This passport link has expired. Ask the owner for a new one." },
  private: { title: "Passport not shared", body: "The owner has turned passport sharing off." },
};

/** Public verification by private link. Elevated read happens only after the token check. */
export default async function SharedPassport({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!allow(`passport.link:${ip}`, 30)) return <Notice title="Too many requests">Please wait a minute and try again.</Notice>;
  const r = await resolveShare(adminRepo(), token);
  log("info", { op: "passport.link.view", status: r.status, entity: r.status === "ok" ? `share:${r.share.id}` : undefined });
  if (r.status !== "ok") return <Notice title={DENIED[r.status].title}>{DENIED[r.status].body}</Notice>;
  const viewer = await getViewer();
  return <PassportView profile={r.profile} isOwner={r.profile.id === viewer.userId} readOnly={true} via="link" />;
}
