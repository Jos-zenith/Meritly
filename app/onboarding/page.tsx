import { getViewer, repoFor } from "@/lib/db";
import { PageHeader } from "@/components/ui/kit";
import { OnboardingForm } from "@/components/onboarding-form";
import { taxonomy } from "@/lib/services/market";
import { INTEREST_OPTIONS } from "@/lib/tasks/taste";

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ goal?: string }> }) {
  const { goal } = await searchParams;
  const viewer = await getViewer();
  const profile = viewer.userId && !viewer.demo ? await (await repoFor(viewer)).getProfile(viewer.userId) : null;
  const skills = taxonomy.skills.map((s) => ({ id: s.id, label: s.label }));
  return (
    <div>
      <PageHeader eyebrow="Step 1 of the loop · under a minute" title="Where are you starting from?" lead="Skills you list here are shown as claims (L0). They never raise your level: only graded work does." />
      {viewer.demo ? (
        <p className="text-ink-soft">You are viewing the read-only demo. Exit the demo (top bar) to create your own profile.</p>
      ) : (
        <OnboardingForm skills={skills} interests={[...INTEREST_OPTIONS]} initial={profile} notSure={goal === "not_sure"} />
      )}
    </div>
  );
}
