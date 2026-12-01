import { z } from "zod/v4";
import { handler, ok } from "@/lib/api";
import { interpretJd } from "@/lib/ai/jd";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ text: z.string().min(80, "Paste the full job description (at least a few lines).").max(15000), sourceId: z.string().max(200).optional() });

/**
 * POST /api/ai/jd { text, sourceId? } -> { interpretation }
 * Traceable JD reading: deterministic (Persona 02 matcher) + AI interpretation (when enabled).
 * The pasted text is not stored. Mappings are confirmed / suggested / unresolved / conflict.
 */
export const POST = handler(Body, async ({ body, viewer }) => {
  const interpretation = await interpretJd(body.text, { sourceId: body.sourceId ?? null, sessionId: viewer.readOnly ? null : viewer.userId });
  return ok({ interpretation });
}, { write: false, op: "ai.jd", rateLimit: { limit: 10 } });
