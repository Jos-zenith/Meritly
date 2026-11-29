import { getViewer, repoFor } from "@/lib/db";
import { PageHeader, Section, Notice } from "@/components/ui/kit";
import { OnboardingForm } from "@/components/onboarding-form";
import { SessionPanel } from "@/components/session-panel";
import { PassportToggle } from "@/components/passport-toggle";
import { taxonomy } from "@/lib/services/market";
import { INTEREST_OPTIONS } from "@/lib/tasks/taste";

export const dynamic = "force-dynamic";

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ signed_in?: string }> }) {
  const { signed_in } = await searchParams;
  const viewer = await getViewer();
  const profile = viewer.userId ? await (await repoFor(viewer)).getProfile(viewer.userId) : null;
  return (
    <div>
      <PageHeader eyebrow="Profile & settings" title={profile ? (profile.display_name ?? profile.handle) : "No profile yet"} lead="Your progress is saved to your session. Keep a way back in: a recovery key (local mode) or an email link (Supabase)." />
      {signed_in && <Notice tone="teal" className="mb-8">Signed in. Your progress is linked to your email.</Notice>}
      {viewer.demo ? <Notice>You are viewing the read-only demo account.</Notice> : (
        <>
          <Section title="Session" kicker="Persistence">
            <SessionPanel backend={viewer.backend} userId={viewer.userId} email={viewer.email} hasProfile={!!profile} />
          </Section>
          {profile && (
            <Section title="Evidence passport" kicker="Consent">
              <div className="flex flex-wrap items-center gap-4 rounded-full bg-white px-6 py-3">
                <PassportToggle isPublic={profile.passport_public} />
                <a className="text-sm underline underline-offset-4" href={`/passport/${profile.handle}`}>/passport/{profile.handle}</a>
              </div>
            </Section>
          )}
          <Section title="Starting point" kicker="Edit">
            <OnboardingForm skills={taxonomy.skills.map((s) => ({ id: s.id, label: s.label }))} interests={[...INTEREST_OPTIONS]} initial={profile} notSure={false} />
          </Section>
        </>
      )}
    </div>
  );
}
