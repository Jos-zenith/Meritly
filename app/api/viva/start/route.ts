import { z } from "zod/v4";
import { handler, ok } from "@/lib/api";
import { startViva } from "@/lib/services/actions";

export const runtime = "nodejs";

export const POST = handler(z.object({ submissionId: z.string() }), async ({ body, viewer, repo }) => {
  const v = await startViva(repo, viewer.userId!, body.submissionId);
  return ok({ vivaId: v.id });
});
