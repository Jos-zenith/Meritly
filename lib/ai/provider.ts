/**
 * Provider adapter boundary. The router (lib/llm/client.ts) talks to a ModelProvider; only the
 * Anthropic adapter below imports a vendor SDK. Swapping or adding a provider means writing one
 * adapter, not touching features.
 *
 * Tests and the evaluation harness inject a provider with setProviderForTests(). Production code
 * never constructs a fake: there is no fallback to canned responses.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod/v4";

export interface ProviderUsage { input_tokens: number; output_tokens: number }

export interface StructuredRequest {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  schema: z.ZodType;
  timeoutMs: number;
}
export interface StructuredResponse {
  /** parsed JSON (NOT yet validated by the caller's schema; the router validates) */
  parsed: unknown;
  stopReason: string | null;
  usage: ProviderUsage;
  /** model that actually served the request */
  model: string;
}

export interface TextRequest { model: string; system: string; user: string; maxTokens: number; timeoutMs: number }

export interface ModelProvider {
  readonly name: string;
  /** true when credentials for this provider exist on the server */
  configured(): boolean;
  structured(r: StructuredRequest): Promise<StructuredResponse>;
  /** Yields text deltas; returns usage when complete. */
  streamText(r: TextRequest): AsyncGenerator<string, { usage: ProviderUsage; model: string; stopReason: string | null }>;
}

/**
 * Request settings per model family. Claude 5.5 models reject explicit thinking budgets; these keep
 * thinking off/minimal because every call here has a small output budget and a validated schema.
 */
function modelParams(model: string): { thinking?: Anthropic.MessageCreateParams["thinking"]; effort?: "low" | "medium" } {
  if (/haiku-5-5/.test(model)) return { thinking: { type: "disabled" }, effort: "low" };
  if (/sonnet-5-5/.test(model)) return { thinking: { type: "between_tools" }, effort: "medium" };
  return {};
}

export class AnthropicProvider implements ModelProvider {
  readonly name = "anthropic";
  private client: Anthropic | null = null;
  configured() { return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN); }
  private sdk(timeoutMs: number) { return (this.client ??= new Anthropic({ timeout: timeoutMs, maxRetries: 1 })); }

  async structured(r: StructuredRequest): Promise<StructuredResponse> {
    const { thinking, effort } = modelParams(r.model);
    const res = await this.sdk(r.timeoutMs).messages.parse({
      model: r.model,
      max_tokens: r.maxTokens,
      system: r.system,
      messages: [{ role: "user", content: r.user }],
      output_config: { format: zodOutputFormat(r.schema), ...(effort ? { effort } : {}) },
      ...(thinking ? { thinking } : {}),
    });
    return { parsed: res.parsed_output, stopReason: res.stop_reason, usage: { input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens }, model: res.model };
  }

  async *streamText(r: TextRequest) {
    const { thinking, effort } = modelParams(r.model);
    const stream = this.sdk(r.timeoutMs).messages.stream({
      model: r.model,
      max_tokens: r.maxTokens,
      system: r.system,
      messages: [{ role: "user", content: r.user }],
      ...(thinking ? { thinking } : {}),
      ...(effort ? { output_config: { effort } } : {}),
    });
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield ev.delta.text;
    }
    const final = await stream.finalMessage();
    return { usage: { input_tokens: final.usage.input_tokens, output_tokens: final.usage.output_tokens }, model: final.model, stopReason: final.stop_reason };
  }
}

let injected: ModelProvider | null = null;
const production = new AnthropicProvider();

/** Tests/evals only. Pass null to restore the production provider. */
export function setProviderForTests(p: ModelProvider | null) { injected = p; }
export const provider = (): ModelProvider => injected ?? production;
export const providerIsTestDouble = () => injected !== null;
