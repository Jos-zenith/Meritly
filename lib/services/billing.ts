/**
 * Billing: Razorpay webhooks -> payments -> entitlements. The browser never changes access.
 *
 *   1. verify   HMAC-SHA256(raw body, RAZORPAY_WEBHOOK_SECRET) == X-Razorpay-Signature (constant time).
 *               Unverified deliveries are rejected and NOT stored.
 *   2. dedupe   (provider, event id) is unique; the id is the X-Razorpay-Event-Id header, or the body
 *               hash when absent. A delivery already processed/ignored is acknowledged and skipped;
 *               one that failed mid-way is processed again (every step below is idempotent).
 *   3. validate payment.captured needs notes.user_id (an existing profile) and notes.plan_code (a
 *               known plan) with the plan's exact amount and currency; otherwise "ignored" with a reason.
 *   4. apply    upsert the payment; grant the plan's entitlements (unique per user/feature/payment);
 *               a full refund (refund.processed) revokes the entitlements granted by that payment.
 *   5. record   event status processed | ignored | failed (failed -> HTTP 500 so Razorpay retries).
 *
 * Payload fields used (payload.payment.entity.{id, order_id, amount, currency, notes},
 * payload.refund.entity.{payment_id, amount}) follow Razorpay's documented webhook payloads;
 * re-verify against the live dashboard's sample payloads before enabling a plan.
 * PLANS is empty until pricing is decided (blueprint ADR-012): no plan, no entitlement.
 */
import crypto from "node:crypto";
import { z } from "zod/v4";
import type { OpsStore, Repo } from "@/lib/db/repo";
import { log } from "@/lib/obs/log";

export interface Plan { features: string[]; amount_minor: number; currency: string; valid_days: number | null }
export const PLANS: Record<string, Plan> = {};

export function verifySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const Event = z.object({
  event: z.string(),
  created_at: z.number().optional(),
  payload: z.object({
    payment: z.object({ entity: z.object({ id: z.string(), order_id: z.string().nullable().optional(), amount: z.number().int().nonnegative(), currency: z.string().length(3), notes: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional() }) }).optional(),
    refund: z.object({ entity: z.object({ id: z.string(), payment_id: z.string(), amount: z.number().int().nonnegative() }) }).optional(),
  }),
});

export interface WebhookResult { status: number; outcome: "rejected" | "duplicate" | "processed" | "ignored" | "failed"; reason?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function processRazorpayWebhook(
  ops: OpsStore, users: Pick<Repo, "getProfile">, rawBody: string, headers: { signature: string | null; eventId: string | null },
  opts: { secret: string; plans?: Record<string, Plan>; now?: () => Date },
): Promise<WebhookResult> {
  const plans = opts.plans ?? PLANS;
  const now = (opts.now ?? (() => new Date()))().toISOString();
  if (!verifySignature(rawBody, headers.signature, opts.secret)) {
    log("warn", { op: "billing.webhook", status: "rejected", error_class: "forbidden", provider: "razorpay" });
    return { status: 401, outcome: "rejected", reason: "invalid signature" };
  }
  let json: unknown;
  try { json = JSON.parse(rawBody); } catch { return { status: 400, outcome: "rejected", reason: "invalid JSON" }; }
  const parsed = Event.safeParse(json);
  const eventId = headers.eventId && /^[A-Za-z0-9_-]{1,100}$/.test(headers.eventId) ? headers.eventId : `body:${crypto.createHash("sha256").update(rawBody).digest("hex")}`;
  const { event, duplicate } = await ops.recordPaymentEvent({ provider: "razorpay", event_id: eventId, event_type: parsed.success ? parsed.data.event : "unparsed", signature_valid: true, payload: json });
  if (duplicate && (event.status === "processed" || event.status === "ignored")) return { status: 200, outcome: "duplicate" };
  const finish = async (status: "processed" | "ignored" | "failed", reason: string | null) => {
    await ops.finishPaymentEvent(event.id, status, reason, now);
    log(status === "failed" ? "error" : "info", { op: "billing.webhook", status, entity: `payment_event:${event.id}`, provider: "razorpay", error: reason ?? undefined });
    return { status: status === "failed" ? 500 : 200, outcome: status, ...(reason ? { reason } : {}) } as WebhookResult;
  };
  if (!parsed.success) return finish("ignored", "payload shape not recognised");
  const e = parsed.data;
  try {
    if (e.event === "payment.captured" && e.payload.payment) {
      const p = e.payload.payment.entity;
      const notes = (Array.isArray(p.notes) ? {} : p.notes ?? {}) as Record<string, unknown>;
      const userId = typeof notes.user_id === "string" && UUID.test(notes.user_id) ? notes.user_id : null;
      const planCode = typeof notes.plan_code === "string" ? notes.plan_code : null;
      const plan = planCode ? plans[planCode] : undefined;
      if (!userId || !(await users.getProfile(userId))) return finish("ignored", "payment without a known Meritly user");
      if (!plan) return finish("ignored", `unknown plan ${planCode ?? "(none)"}`);
      if (p.amount !== plan.amount_minor || p.currency.toUpperCase() !== plan.currency) return finish("ignored", `amount/currency ${p.amount} ${p.currency} does not match plan ${planCode}`);
      const pay = await ops.upsertPayment({ provider: "razorpay", provider_payment_id: p.id, provider_order_id: p.order_id ?? null, user_id: userId, plan_code: planCode!, amount_minor: p.amount, currency: p.currency.toUpperCase(), status: "captured", captured_at: now, refunded_at: null, event_id: event.id });
      if (pay.status === "refunded") return finish("ignored", "payment already refunded");
      for (const feature of plan.features) {
        await ops.grantEntitlement({ user_id: userId, feature, source: "payment", source_ref: p.id, valid_from: now, valid_to: plan.valid_days ? new Date(Date.parse(now) + plan.valid_days * 86_400_000).toISOString() : null });
      }
      return finish("processed", null);
    }
    if (e.event === "refund.processed" && e.payload.refund) {
      const r = e.payload.refund.entity;
      const pay = await ops.getPayment("razorpay", r.payment_id);
      if (!pay) return finish("ignored", "refund for an unknown payment");
      if (r.amount < pay.amount_minor) return finish("ignored", "partial refund: entitlements kept");
      await ops.upsertPayment({ ...pay, status: "refunded", refunded_at: now });
      await ops.revokeEntitlementsBySource(pay.provider_payment_id, `refund ${r.id}`, now);
      return finish("processed", null);
    }
    return finish("ignored", `event ${e.event} not handled`);
  } catch (err) {
    return finish("failed", (err as Error).message.slice(0, 500));
  }
}

/** Server-side entitlement check: the only way features should be gated. */
export async function can(repo: Pick<Repo, "activeEntitlements">, userId: string, feature: string, now = new Date()): Promise<boolean> {
  return (await repo.activeEntitlements(userId, now.toISOString())).some((e) => e.feature === feature);
}
