/**
 * LLM router: tiered models, structured JSON output validated with Zod, one corrective retry with
 * the validation error appended, fallback to the other tier on provider errors, sha256 response
 * cache, per-session rate limit, call log with prompt version, error class and cost.
 *
 * Vendor SDK calls live only in lib/ai/provider.ts; this router is provider-agnostic and testable
 * offline with an injected provider.
 */
import crypto from "node:crypto";
import type { z } from "zod/v4";
import { provider } from "@/lib/ai/provider";
import { costUsd } from "@/lib/ai/registry";
import { CALL_TIMEOUT_MS, CallType, llmEnabled, MODELS, SESSION_LIMIT_PER_HOUR, Tier, TIER_OF, TOKEN_BUDGET } from "./config";
import { llmStore, type CallLogEntry } from "./store";

export type UnavailableReason = "no_key" | "rate_limited" | "provider_error" | "invalid_output";

export class LlmUnavailable extends Error {
  constructor(public reason: UnavailableReason, message: string) { super(message); }
}

export const FRIENDLY: Record<UnavailableReason, string> = {
  no_key: "AI features are switched off on this deployment (no model API key). Deterministic grading still works.",
  rate_limited: `You've reached the limit of ${SESSION_LIMIT_PER_HOUR} AI calls this hour. Deterministic tasks still work; AI features come back within the hour.`,
  provider_error: "The AI provider didn't respond. Your work is saved; try again in a minute.",
  invalid_output: "The AI returned something we couldn't verify, so we didn't use it. Your work is saved; try again.",
};

export interface CallMeta {
  model: string;
  provider: string;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_hit: boolean;
  fallback: boolean;
  prompt_version: string;
  /** retries used inside this call (0 or 1) */
  retries: number;
  cost_usd: number | null;
}

const otherTier = (t: Tier): Tier => (t === "fast" ? "judge" : "fast");

export const normalise = (s: string) => s.replace(/\s+/g, " ").trim();
export const cacheKey = (promptVersion: string, model: string, input: string) =>
  crypto.createHash("sha256").update(`${promptVersion}\u0000${model}\u0000${normalise(input)}`).digest("hex");

async function rateCheck(sessionId?: string | null) {
  if (!sessionId) return;
  const since = new Date(Date.now() - 3_600_000).toISOString();
  if ((await llmStore().countCalls(sessionId, since)) >= SESSION_LIMIT_PER_HOUR) throw new LlmUnavailable("rate_limited", FRIENDLY.rate_limited);
}

const log = (e: Omit<CallLogEntry, "at">) => llmStore().logCall({ ...e, at: new Date().toISOString() }).catch(() => undefined);

/** Total time one structured call may take, including retries and the fallback tier. */
export const CALL_DEADLINE_MS = 40_000;

class ProviderDeadline extends Error { constructor() { super("AI call deadline exceeded"); } }

/** Reject when `ms` passes; the underlying request is abandoned (its result is ignored). */
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ProviderDeadline()), ms); })]).finally(() => clearTimeout(timer));
}

export interface StructuredOpts<S extends z.ZodType> {
  callType: CallType;
  promptVersion: string;
  system: string;
  user: string;
  schema: S;
  sessionId?: string | null;
  cache?: boolean;
  /** Semantic validation beyond the schema. Return an error message to trigger the single retry. */
  validate?: (data: z.infer<S>) => string | null;
  /** Override the tier (e.g. the second judge run uses the same tier). */
  tier?: Tier;
  /** Disable the cross-tier fallback (graded evaluations pin the judge model). */
  noFallback?: boolean;
}

export async function callStructured<S extends z.ZodType>(o: StructuredOpts<S>): Promise<{ data: z.infer<S>; meta: CallMeta }> {
  if (!llmEnabled()) throw new LlmUnavailable("no_key", FRIENDLY.no_key);
  const p = provider();
  const tier = o.tier ?? TIER_OF[o.callType];
  const primary = MODELS[tier];
  const key = cacheKey(o.promptVersion, primary, o.system + "\n" + o.user);
  const store = llmStore();

  if (o.cache !== false) {
    const hit = await store.getCache(key).catch(() => null);
    const parsed = hit ? o.schema.safeParse(hit) : null;
    if (parsed?.success && !o.validate?.(parsed.data)) {
      await log({ call_type: o.callType, model: primary, provider: p.name, prompt_version: o.promptVersion, latency_ms: 0, input_tokens: 0, output_tokens: 0, cache_hit: true, ok: true, fallback: false, error_class: null, cost_usd: 0, session_id: o.sessionId ?? null });
      return { data: parsed.data, meta: { model: primary, provider: p.name, latency_ms: 0, input_tokens: 0, output_tokens: 0, cache_hit: true, fallback: false, prompt_version: o.promptVersion, retries: 0, cost_usd: 0 } };
    }
  }
  await rateCheck(o.sessionId);

  // One budget for the whole call (QA-006). Without it, SDK timeout × SDK retry × corrective retry
  // × fallback tier could run to ~240 s, past every route's 60 s limit, so the platform would kill
  // the request mid-call instead of the student getting a clean "AI unavailable".
  const deadline = Date.now() + CALL_DEADLINE_MS;
  const attempt = async (model: string, fallback: boolean) => {
    let user = o.user;
    for (let i = 0; i < 2; i++) {
      const t0 = Date.now();
      const left = deadline - Date.now();
      if (left <= 0) throw new ProviderDeadline();
      const res = await withDeadline(p.structured({ model, system: o.system, user, maxTokens: TOKEN_BUDGET[o.callType], schema: o.schema, timeoutMs: Math.min(CALL_TIMEOUT_MS, left) }), left);
      const cost = costUsd(res.model, res.usage.input_tokens, res.usage.output_tokens);
      const meta: CallMeta = { model: res.model, provider: p.name, latency_ms: Date.now() - t0, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens, cache_hit: false, fallback, prompt_version: o.promptVersion, retries: i, cost_usd: cost };
      const parsed = o.schema.safeParse(res.parsed);
      const errClass = res.stopReason === "refusal" ? "refusal" : res.stopReason === "max_tokens" ? "truncated" : !parsed.success ? "schema" : null;
      const semantic = !errClass && parsed.success ? o.validate?.(parsed.data) ?? null : null;
      const err = errClass ?? (semantic ? "semantic" : null);
      await log({ call_type: o.callType, model: res.model, provider: p.name, prompt_version: o.promptVersion, latency_ms: meta.latency_ms, input_tokens: meta.input_tokens, output_tokens: meta.output_tokens, cache_hit: false, ok: !err, fallback, error_class: err, cost_usd: cost, session_id: o.sessionId ?? null });
      if (!err && parsed.success) return { data: parsed.data as z.infer<S>, meta };
      // A refusal is final: retrying a declined request just spends tokens.
      if (errClass === "refusal") break;
      const detail = errClass === "schema" && !parsed.success ? parsed.error.message : errClass === "truncated" ? "output was cut off; be more concise" : semantic;
      user = `${o.user}\n\nYour previous output failed validation: ${String(detail).slice(0, 800)}\nReturn corrected JSON that satisfies every rule.`;
    }
    throw new LlmUnavailable("invalid_output", FRIENDLY.invalid_output);
  };

  try {
    const out = await attempt(primary, false);
    if (o.cache !== false) await store.setCache(key, out.data, primary).catch(() => undefined);
    return out;
  } catch (e) {
    if (e instanceof LlmUnavailable) throw e;
    await log({ call_type: o.callType, model: primary, provider: p.name, prompt_version: o.promptVersion, latency_ms: 0, input_tokens: 0, output_tokens: 0, cache_hit: false, ok: false, fallback: false, error_class: e instanceof ProviderDeadline ? "timeout" : "provider", cost_usd: null, session_id: o.sessionId ?? null });
    if (o.noFallback) throw new LlmUnavailable("provider_error", FRIENDLY.provider_error);
    // Provider error or timeout: fall back to the other tier once.
    try {
      return await attempt(MODELS[otherTier(tier)], true);
    } catch (e2) {
      if (e2 instanceof LlmUnavailable) throw e2;
      throw new LlmUnavailable("provider_error", FRIENDLY.provider_error);
    }
  }
}

/** Streamed plain-text call. Yields text deltas; returns meta at the end. */
export async function* streamText(o: { callType: CallType; promptVersion: string; system: string; user: string; sessionId?: string | null }): AsyncGenerator<string, CallMeta> {
  if (!llmEnabled()) throw new LlmUnavailable("no_key", FRIENDLY.no_key);
  await rateCheck(o.sessionId);
  const p = provider();
  const model = MODELS[TIER_OF[o.callType]];
  const t0 = Date.now();
  try {
    const gen = p.streamText({ model, system: o.system, user: o.user, maxTokens: TOKEN_BUDGET[o.callType], timeoutMs: CALL_TIMEOUT_MS });
    let r = await gen.next();
    while (!r.done) { yield r.value; r = await gen.next(); }
    const { usage, model: served } = r.value;
    const cost = costUsd(served, usage.input_tokens, usage.output_tokens);
    const meta: CallMeta = { model: served, provider: p.name, latency_ms: Date.now() - t0, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, cache_hit: false, fallback: false, prompt_version: o.promptVersion, retries: 0, cost_usd: cost };
    await log({ call_type: o.callType, model: served, provider: p.name, prompt_version: o.promptVersion, latency_ms: meta.latency_ms, input_tokens: meta.input_tokens, output_tokens: meta.output_tokens, cache_hit: false, ok: true, fallback: false, error_class: null, cost_usd: cost, session_id: o.sessionId ?? null });
    return meta;
  } catch (e) {
    if (e instanceof LlmUnavailable) throw e;
    await log({ call_type: o.callType, model, provider: p.name, prompt_version: o.promptVersion, latency_ms: Date.now() - t0, input_tokens: 0, output_tokens: 0, cache_hit: false, ok: false, fallback: false, error_class: "provider", cost_usd: null, session_id: o.sessionId ?? null });
    throw new LlmUnavailable("provider_error", FRIENDLY.provider_error);
  }
}
