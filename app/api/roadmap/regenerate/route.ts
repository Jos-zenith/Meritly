import { handler, ok, requireProfile } from "@/lib/api";
import { currentRoadmap } from "@/lib/services/actions";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = handler(null, async ({ viewer, repo }) => {
  const profile = await requireProfile(repo, viewer);
  const r = await currentRoadmap(repo, profile, { force: true, persist: true, sessionId: viewer.userId! });
  return ok({ id: r.row?.id, reason: r.row?.reason });
});
