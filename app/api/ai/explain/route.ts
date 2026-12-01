import { z } from "zod/v4";
import { handler, ok, requireProfile } from "@/lib/api";
import { evaluateExplanation, MAX_EXPLANATION } from "@/lib/ai/explain";
import { DomainError } from "@/lib/obs/log";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ submissionId: z.string().uuid(), explanation: z.string().min(1).max(MAX_EXPLANATION * 2) });

/**
 * POST /api/ai/explain { submissionId, explanation } -> { evaluation }
 * AI review of the student's reasoning about their own graded work. Stored in ai_evaluations;
 * never changes the grade, evidence or levels. Status is "unavailable" when AI is off.
 */
export const POST = handler(Body, async ({ body, viewer, repo }) => {
  await requireProfile(repo, viewer);
  const sub = await repo.getSubmission(body.submissionId);
  if (!sub || sub.user_id !== viewer.userId) throw new DomainError("not_found", "submission_not_found", "Submission not found.");
  const evaluation = await evaluateExplanation(repo, viewer.userId!, sub, body.explanation, viewer.userId);
  return ok({ evaluation });
}, { op: "ai.explain", rateLimit: { limit: 6 } });
