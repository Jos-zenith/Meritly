import { NextResponse } from "next/server";
import { adminRepo, opsStore } from "@/lib/db";
import { processRazorpayWebhook } from "@/lib/services/billing";
import { log, requestIdFrom } from "@/lib/obs/log";

export const runtime = "nodejs";

/**
 * POST /api/billing/razorpay/webhook   (no session; authenticated by HMAC signature)
 * Headers: X-Razorpay-Signature (required), X-Razorpay-Event-Id (dedupe key; body hash if absent)
 * 200 processed | ignored | duplicate · 401 bad signature · 400 bad JSON · 500 failed (provider retries)
 * 503 when RAZORPAY_WEBHOOK_SECRET is not configured. Body is read raw: the signature covers bytes.
 */
export async function POST(req: Request) {
  const requestId = requestIdFrom(req.headers.get("x-request-id"));
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    log("warn", { op: "billing.webhook", request_id: requestId, status: "unconfigured" });
    return NextResponse.json({ ok: false, code: "billing_unconfigured" }, { status: 503 });
  }
  const raw = await req.text();
  if (raw.length > 256_000) return NextResponse.json({ ok: false, code: "too_large" }, { status: 413 });
  const r = await processRazorpayWebhook(opsStore(), adminRepo(), raw, { signature: req.headers.get("x-razorpay-signature"), eventId: req.headers.get("x-razorpay-event-id") }, { secret });
  return NextResponse.json({ ok: r.status < 400, outcome: r.outcome }, { status: r.status, headers: { "x-request-id": requestId } });
}
