import { z } from "zod/v4";
import { getViewer, repoFor } from "@/lib/db";
import { fail, ok } from "@/lib/api";
import { answerViva } from "@/lib/services/actions";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ answer: z.string().min(5).max(2000) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await getViewer();
  if (viewer.readOnly || !viewer.userId) return fail("Read-only demo.", 403);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Write at least a sentence.");
  const repo = await repoFor(viewer);
  const viva = await repo.getViva(id);
  if (!viva || viva.user_id !== viewer.userId) return fail("Viva not found.", 404);
  try {
    const r = await answerViva(repo, viewer.userId, viva, parsed.data.answer, viewer.userId);
    return ok(r);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not score the answer.", 400);
  }
}
