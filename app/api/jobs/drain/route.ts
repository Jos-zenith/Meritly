import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { opsStore } from "@/lib/db";
import { runJobs } from "@/lib/jobs/runner";
import { jobHandlers, sweepStuckAttempts } from "@/lib/jobs/handlers";
import { log } from "@/lib/obs/log";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Vercel Cron sends GET with "Authorization: Bearer <CRON_SECRET>". Constant-time comparison. */
function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(`Bearer ${secret}`), b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * GET /api/jobs/drain                  sweep stuck attempts, then run due jobs within ~45 s
 * GET /api/jobs/drain?status=dead      list dead-lettered jobs (operations)
 * 401 without the cron secret; 503 when CRON_SECRET is not configured.
 */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ ok: false, code: "cron_unconfigured" }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ ok: false, code: "unauthorised" }, { status: 401 });
  const ops = opsStore();
  const status = new URL(req.url).searchParams.get("status");
  if (status === "dead" || status === "failed") {
    const jobs = await ops.listJobs({ status });
    return NextResponse.json({ ok: true, jobs: jobs.map(({ payload: _p, ...j }) => j) });
  }
  const swept = await sweepStuckAttempts(ops);
  const report = await runJobs(ops, jobHandlers(), { budgetMs: 45_000 });
  log("info", { op: "jobs.drain", status: "ok", swept, ...report });
  return NextResponse.json({ ok: true, swept, ...report });
}
