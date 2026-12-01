import { handler } from "@/lib/api";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

/** GET /api/me/export -> JSON download of everything Meritly holds about the signed-in user. */
export const GET = handler(null, async ({ viewer, repo }) => {
  const data = await repo.exportUser(viewer.userId!);
  return new NextResponse(JSON.stringify({ exported_at: new Date().toISOString(), user_id: viewer.userId, ...data }, null, 1), {
    headers: { "content-type": "application/json", "content-disposition": `attachment; filename="meritly-export-${new Date().toISOString().slice(0, 10)}.json"`, "cache-control": "no-store" },
  });
}, { op: "me.export", rateLimit: { limit: 5 } });
