import { NextResponse } from "next/server";
import { practiceFile } from "@/lib/assessment/private/fraud";

export const runtime = "nodejs";

/**
 * GET /api/assess/practice/ml.fraud_imbalanced?file=train|stdin
 * Public practice data (fixed public seed, never a graded dataset). Cached: it is deterministic.
 */
export async function GET(req: Request, { params }: { params: Promise<{ assessmentId: string }> }) {
  const { assessmentId } = await params;
  const file = new URL(req.url).searchParams.get("file") === "stdin" ? "stdin" : "train";
  if (assessmentId !== "ml.fraud_imbalanced") return NextResponse.json({ ok: false, code: "not_found" }, { status: 404 });
  return new NextResponse(practiceFile(file), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="fraud_practice_${file}.${file === "train" ? "csv" : "txt"}"`, "cache-control": "public, max-age=86400" },
  });
}
