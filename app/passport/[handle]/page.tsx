import { notFound, redirect } from "next/navigation";
import { adminRepo, getViewer, repoFor } from "@/lib/db";
import { PassportView } from "@/components/passport-view";
import { Notice } from "@/components/ui/kit";

export const dynamic = "force-dynamic";

export default async function Passport({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const viewer = await getViewer();
  const ownRepo = await repoFor(viewer);
  if (handle === "me") {
    const me = viewer.userId ? await ownRepo.getProfile(viewer.userId) : null;
    if (!me) redirect("/onboarding");
    redirect(`/passport/${me.handle}`);
  }
  // Public read goes through the server with the consent check; owners always see their own.
  const profile = await adminRepo().getProfileByHandle(handle);
  if (!profile) notFound();
  const isOwner = profile.id === viewer.userId;
  if (!profile.passport_public && !isOwner) {
    return <Notice title="This passport is private">Its owner hasn&apos;t made it public. Passports are hidden until the owner turns on sharing.</Notice>;
  }
  return <PassportView profile={profile} isOwner={isOwner} readOnly={viewer.readOnly} via="handle" />;
}
