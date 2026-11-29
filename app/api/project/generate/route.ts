import { handler, ok, requireProfile } from "@/lib/api";
import { generateProject } from "@/lib/services/actions";

export const runtime = "nodejs";

/** New seeded dataset + FAST-tier brief for the weakest High-weight competency; graded by the same hidden tests. */
export const POST = handler(null, async ({ viewer, repo }) => {
  const profile = await requireProfile(repo, viewer);
  const p = await generateProject(repo, profile, viewer.userId!);
  return ok({ projectId: p.id, taskId: p.task_id });
});
