import { handler, ok } from "@/lib/api";
import { liveAiCheck } from "@/lib/llm/live-check";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Live, uncached FAST-tier call on a fixed sample JD (counts toward the session's AI limit).
 * Rate-limited per user and per address (QA-001): anonymous callers have no session AI limit.
 */
export const POST = handler(null, async ({ viewer }) => ok({ result: await liveAiCheck(viewer.readOnly ? null : viewer.userId) }), { write: false, op: "ai.check", rateLimit: { limit: 2 } });
