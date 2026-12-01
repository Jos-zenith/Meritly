import { z } from "zod/v4";
import { getViewer, repoFor } from "@/lib/db";
import { fail, normaliseError, ok, readJson } from "@/lib/api";
import { answerViva } from "@/lib/services/actions";
import { log, requestIdFrom } from "@/lib/obs/log";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ answer: z.string().min(5).max(2000) });

/** POST /api/viva/:id/answer { answer } -> { turn, result } (result + L3 evidence recorded atomically on the last turn) */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(req.headers.get("x-request-id"));
  const { id } = await params;
  const viewer = await getViewer();
  if (viewer.readOnly || !viewer.userId) return fail("Read-only demo.", 403, "read_only", requestId);
  const parsed = Body.safeParse(await readJson(req).catch(() => null));
  if (!parsed.success) return fail("Write at least a sentence.", 400, "validation", requestId);
  try {
    const repo = await repoFor(viewer);
    const viva = await repo.getViva(id);
    if (!viva) return fail("Viva not found.", 404, "viva_not_found", requestId);
    const r = await answerViva(repo, viewer.userId, viva, parsed.data.answer, viewer.userId);
    return ok(r);
  } catch (e) {
    // Expected flow errors from answerViva ("No open question.") are plain Errors with safe text.
    if (e instanceof Error && /^No open question/.test(e.message)) return fail(e.message, 409, "no_open_question", requestId);
    const d = normaliseError(e);
    log(d.cls === "internal" ? "error" : "warn", { op: "viva.answer", request_id: requestId, actor: viewer.userId, error_class: d.cls, error: (e as Error).message });
    return fail(d.message, d.status, d.code, requestId);
  }
}
