import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";
import { submitT3 } from "@/lib/services/actions";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = handler(z.object({ text: z.string().min(20).max(3000), t2SubmissionId: z.string() }), async ({ body, viewer, repo }) => {
  await requireProfile(repo, viewer);
  const sub = await submitT3(repo, viewer.userId!, body.text, body.t2SubmissionId, viewer.userId!);
  return ok({ submissionId: sub.id });
});
