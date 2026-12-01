import { notFound, redirect } from "next/navigation";
import { getViewer, repoFor } from "@/lib/db";
import { DetLabel, PageHeader, Tag, AiLabel } from "@/components/ui/kit";
import { AuditWorkspace } from "@/components/audit-workspace";
import { AI_QUERY, AUDIT_ID, DEFECTS } from "@/lib/tasks/audit";
import { newSeed } from "@/lib/services/actions";
import { schemaWithSamples } from "@/lib/services/workspace";
import { gradable } from "@/lib/assessment/private/quickkart";
import { visibleExpected, visibleTables } from "@/lib/grader/harness";

export const dynamic = "force-dynamic";

export default async function AuditPage({ params }: { params: Promise<{ auditId: string }> }) {
  const { auditId } = await params;
  if (auditId !== AUDIT_ID) notFound();
  const viewer = await getViewer();
  const repo = await repoFor(viewer);
  const profile = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!profile) redirect("/onboarding");
  const seed = newSeed();
  return (
    <div>
      <PageHeader eyebrow="AI-output audit · 10 min" title="An AI wrote this query. It looks right. It isn't." lead="It is meant to compute October 2026 net revenue by category under T2's rules. Mark each suspect line (click its line number) and say in one line what goes wrong in the numbers. Then fix the query on the right.">
        <div className="flex flex-wrap gap-2">
          <DetLabel /><Tag tone="ink">“Fixed” = your query passes that defect&apos;s witness dataset</Tag><AiLabel /><Tag tone="purple" solid>AI-verified ✓ needs all 3 fixed, ≥ 2 found without a hint</Tag>
        </div>
      </PageHeader>
      <AuditWorkspace aiQuery={AI_QUERY} hints={DEFECTS.map((d) => ({ id: d.id, hint: d.hint }))} seed={seed} schema={schemaWithSamples(seed)} readOnly={viewer.readOnly} visibleExpected={visibleExpected(gradable("t2_revenue"), seed)} visibleTables={visibleTables(seed)} />
    </div>
  );
}
