/**
 * Streams the next viva question (JUDGE tier). Protocol: text deltas, then
 * "\u0000" + JSON(turn). The recorded turn may differ from the streamed text:
 * if the model's quote is not verbatim in the submission, a grounded template
 * question replaces it (the client shows the recorded version).
 */
import { getViewer, repoFor } from "@/lib/db";
import { fail } from "@/lib/api";
import { nextVivaQuestion, recordQuestion, vivaContext } from "@/lib/services/actions";
import { streamVivaQuestion, vivaSchedule } from "@/lib/llm/prompts/viva";
import { isV2, vivaDone } from "@/lib/ai/viva/service";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await getViewer();
  if (viewer.readOnly || !viewer.userId) return fail("Read-only demo: exit the demo to run your own viva.", 403);
  const repo = await repoFor(viewer);
  const viva = await repo.getViva(id);
  if (!viva || viva.user_id !== viewer.userId) return fail("Viva not found.", 404);
  if (viva.turns.length && !viva.turns[viva.turns.length - 1].answer) return fail("Answer the current question first.", 400);
  const sub = (await repo.getSubmission(viva.submission_id))!;
  const enc = new TextEncoder();

  // viva@2 (all new vivas): the deterministic policy picks the stage; the question is a validated
  // structured output (or a grounded template), sent as one record (same "\u0000" + JSON protocol).
  if (isV2(viva.turns)) {
    if (viva.result || vivaDone(viva.turns)) return fail("This viva is finished.", 400);
    const turn = await nextVivaQuestion(repo, viva, sub, viewer.userId);
    if (!turn) return fail("This viva is finished.", 400);
    return new Response(enc.encode("\u0000" + JSON.stringify(turn)), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }

  // viva@1 sessions started before 30 Nov 2026 finish on their original protocol.
  if (viva.result || viva.turns.length >= 3) return fail("This viva is finished.", 400);
  const ctx = vivaContext(sub);
  const p = vivaSchedule(ctx.tests.filter((t) => t.status === "fail").map((t) => t.title))[viva.turns.length];

  const stream = new ReadableStream({
    async start(controller) {
      let raw = "";
      try {
        const gen = streamVivaQuestion(ctx, p, viva.turns.map((t) => t.question), viewer.userId);
        for await (const chunk of gen) {
          raw += chunk;
          controller.enqueue(enc.encode(chunk));
        }
      } catch {
        raw = ""; // AI unavailable: the grounded template question is used
      }
      const turn = await recordQuestion(repo, viva, sub, raw || null);
      controller.enqueue(enc.encode("\u0000" + JSON.stringify(turn)));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
