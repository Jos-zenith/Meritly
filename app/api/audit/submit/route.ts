import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";
import { submitAudit } from "@/lib/services/actions";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  sql: z.string().min(1).max(20000),
  marks: z.array(z.number().int().min(1).max(200)).max(40),
  explanations: z.record(z.string(), z.string().max(400)),
  hints_used: z.array(z.enum(["D1", "D2", "D3"])),
});

export const POST = handler(Body, async ({ body, viewer, repo }) => {
  await requireProfile(repo, viewer);
  const sub = await submitAudit(repo, viewer.userId!, body, viewer.userId!);
  return ok({ submissionId: sub.id });
});
