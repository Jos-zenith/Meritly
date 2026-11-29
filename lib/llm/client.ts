/**
 * LLM router (7.1): tiered models, structured JSON output validated with Zod,
 * one retry with the validation error appended, fallback to the other tier on
 * provider errors, sha256 response cache, per-session rate limit, call log.
 */
import crypto from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod/v4";
import { CALL_TIMEOUT_MS, CallType, llmEnabled, MODELS, SESSION_LIMIT_PER_HOUR, Tier, TIER_OF, TOKEN_BUDGET } from "./config";
import { llmStore } from "./store";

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
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_hit: boolean;
  fallback: boolean;
  prompt_version: string;
}

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ timeout: CALL_TIMEOUT_MS, maxRetries: 1 }));

const otherTier = (t: Tier): Tier => (t === "fast" ? "judge" : "fast");

/** Claude 5.5-family request settings: thinking off (budgets are small), modest effort. */
function modelParams(model: string): Pick<Anthropic.MessageCreateParams, "thinking"> & { effort?: "low" | "medium" } {
  if (/haiku-5-5/.test(model)) return { thinking: { type: "disabled" }, effort: "low" };
  if (/sonnet-5-5/.test(model)) return { thinking: { type: "between_tools" }, effort: "medium" };
  return {};
}

export const normalise = (s: string) => s.replace(/\s+/g, " ").trim();
export const cacheKey = (promptVersion: string, model: string, input: string) =>
  crypto.createHash("sha256").update(`${promptVersion}\u0000${model}\u0000${normalise(input)}`).digest("hex");

async function rateCheck(sessionId?: string | null) {
  if (!sessionId) return;
  const since = new Date(Date.now() - 3_600_000).toISOString();
  if ((await llmStore().countCalls(sessionId, since)) >= SESSION_LIMIT_PER_HOUR) throw new LlmUnavailable("rate_limited", FRIENDLY.rate_limited);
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
}

export async function callStructured<S extends z.ZodType>(o: StructuredOpts<S>): Promise<{ data: z.infer<S>; meta: CallMeta }> {
  if (!llmEnabled()) throw new LlmUnavailable("no_key", FRIENDLY.no_key);
  const tier = o.tier ?? TIER_OF[o.callType];
  const primary = MODELS[tier];
  const key = cacheKey(o.promptVersion, primary, o.system + "\n" + o.user);
  const store = llmStore();

  if (o.cache !== false) {
    const hit = await store.getCache(key);
    const parsed = hit ? o.schema.safeParse(hit) : null;
    if (parsed?.success) {
      await store.logCall({ call_type: o.callType, model: primary, latency_ms: 0, input_tokens: 0, output_tokens: 0, cache_hit: true, ok: true, fallback: false, session_id: o.sessionId ?? null, at: new Date().toISOString() });
      return { data: parsed.data, meta: { model: primary, latency_ms: 0, input_tokens: 0, output_tokens: 0, cache_hit: true, fallback: false, prompt_version: o.promptVersion } };
    }
  }
  await rateCheck(o.sessionId);

  const attempt = async (model: string, fallback: boolean) => {
    let user = o.user;
    for (let i = 0; i < 2; i++) {
      const t0 = Date.now();
      const { thinking, effort } = modelParams(model);
      const res = await anthropic().messages.parse({
        model,
        max_tokens: TOKEN_BUDGET[o.callType],
        system: o.system,
        messages: [{ role: "user", content: user }],
        output_config: { format: zodOutputFormat(o.schema), ...(effort ? { effort } : {}) },
        ...(thinking ? { thinking } : {}),
      });
      const meta: CallMeta = { model, latency_ms: Date.now() - t0, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens, cache_hit: false, fallback, prompt_version: o.promptVersion };
      const parsed = o.schema.safeParse(res.parsed_output);
      const err = res.stop_reason === "refusal" ? "refused" : !parsed.success ? parsed.error.message : o.validate?.(parsed.data) ?? null;
      await store.logCall({ call_type: o.callType, model, latency_ms: meta.latency_ms, input_tokens: meta.input_tokens, output_tokens: meta.output_tokens, cache_hit: false, ok: !err, fallback, session_id: o.sessionId ?? null, at: new Date().toISOString() });
      if (!err && parsed.success) return { data: parsed.data as z.infer<S>, meta };
      user = `${o.user}\n\nYour previous output failed validation: ${String(err).slice(0, 800)}\nReturn corrected JSON that satisfies every rule.`;
    }
    throw new LlmUnavailable("invalid_output", FRIENDLY.invalid_output);
  };

  try {
    const out = await attempt(primary, false);
    if (o.cache !== false) await store.setCache(key, out.data, primary);
    return out;
  } catch (e) {
    if (e instanceof LlmUnavailable) throw e;
    // Provider error or timeout: fall back to the other tier once.
    try {
      return await attempt(MODELS[otherTier(tier)], true);
    } catch (e2) {
      if (e2 instanceof LlmUnavailable) throw e2;
      throw new LlmUnavailable("provider_error", FRIENDLY.provider_error);
    }
  }
}

/** Streamed plain-text call (viva questions). Yields text deltas; returns meta at the end. */
export async function* streamText(o: { callType: CallType; promptVersion: string; system: string; user: string; sessionId?: string | null }): AsyncGenerator<string, CallMeta> {
  if (!llmEnabled()) throw new LlmUnavailable("no_key", FRIENDLY.no_key);
  await rateCheck(o.sessionId);
  const model = MODELS[TIER_OF[o.callType]];
  const { thinking, effort } = modelParams(model);
  const t0 = Date.now();
  let stream;
  try {
    stream = anthropic().messages.stream({
      model,
      max_tokens: TOKEN_BUDGET[o.callType],
      system: o.system,
      messages: [{ role: "user", content: o.user }],
      ...(thinking ? { thinking } : {}),
      ...(effort ? { output_config: { effort } } : {}),
    });
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield ev.delta.text;
    }
    const final = await stream.finalMessage();
    const meta: CallMeta = { model, latency_ms: Date.now() - t0, input_tokens: final.usage.input_tokens, output_tokens: final.usage.output_tokens, cache_hit: false, fallback: false, prompt_version: o.promptVersion };
    await llmStore().logCall({ call_type: o.callType, model, latency_ms: meta.latency_ms, input_tokens: meta.input_tokens, output_tokens: meta.output_tokens, cache_hit: false, ok: true, fallback: false, session_id: o.sessionId ?? null, at: new Date().toISOString() });
    return meta;
  } catch (e) {
    if (e instanceof LlmUnavailable) throw e;
    await llmStore().logCall({ call_type: o.callType, model, latency_ms: Date.now() - t0, input_tokens: 0, output_tokens: 0, cache_hit: false, ok: false, fallback: false, session_id: o.sessionId ?? null, at: new Date().toISOString() });
    throw new LlmUnavailable("provider_error", FRIENDLY.provider_error);
  }
}
