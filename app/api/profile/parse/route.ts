import { z } from "zod/v4";
import { handler, ok } from "@/lib/api";
import { parseProfileText } from "@/lib/engine/profile-parse";
import { taxonomy } from "@/lib/services/market";

export const runtime = "nodejs";

/** Deterministic one-line profile parser (no LLM). */
export const POST = handler(z.object({ text: z.string().min(3).max(400) }), async ({ body }) => ok({ parsed: parseProfileText(body.text, taxonomy) }), { write: false });
