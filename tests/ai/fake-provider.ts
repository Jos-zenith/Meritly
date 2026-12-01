/**
 * Scripted ModelProvider for tests and offline evaluation. Responses are produced by a handler
 * that sees the full request, so tests can assert on prompts and return malformed, refused or
 * adversarial outputs. Never used in production code paths.
 */
import type { ModelProvider, StructuredRequest, StructuredResponse, TextRequest } from "@/lib/ai/provider";
import type { CallLogEntry, LlmStore } from "@/lib/llm/store";

export type Handler = (r: StructuredRequest, n: number) => Partial<StructuredResponse> | Error;

export class FakeProvider implements ModelProvider {
  readonly name = "fake";
  calls: StructuredRequest[] = [];
  constructor(private handler: Handler) {}
  configured() { return true; }
  async structured(r: StructuredRequest): Promise<StructuredResponse> {
    this.calls.push(r);
    const out = this.handler(r, this.calls.length);
    if (out instanceof Error) throw out;
    return { parsed: out.parsed ?? null, stopReason: out.stopReason ?? "end_turn", usage: out.usage ?? { input_tokens: Math.ceil((r.system.length + r.user.length) / 4), output_tokens: 120 }, model: out.model ?? r.model };
  }
  async *streamText(r: TextRequest): AsyncGenerator<string, { usage: { input_tokens: number; output_tokens: number }; model: string; stopReason: string | null }> {
    yield "";
    return { usage: { input_tokens: Math.ceil((r.system.length + r.user.length) / 4), output_tokens: 0 }, model: r.model, stopReason: "end_turn" };
  }
}

/** Extract the content of the first fenced block with this label from a prompt. */
export function fenced(prompt: string, label: string): string {
  const m = prompt.match(new RegExp(`<${label.toUpperCase()}_([0-9a-f]{10})>\\n([\\s\\S]*?)\\n</${label.toUpperCase()}_\\1>`));
  return m ? m[2] : "";
}
/** Strip "NN| " line numbers added to submissions in prompts. */
export const unnumber = (s: string) => s.split("\n").map((l) => l.replace(/^\s*\d+\|\s?/, "")).join("\n");

/** In-memory LLM store (cache + call log) for tests. */
export class MemStore implements LlmStore {
  cache = new Map<string, unknown>();
  log: CallLogEntry[] = [];
  async getCache(k: string) { return this.cache.get(k) ?? null; }
  async setCache(k: string, v: unknown) { this.cache.set(k, v); }
  async logCall(e: CallLogEntry) { this.log.push(e); }
  async countCalls(s: string, since: string) { return this.log.filter((e) => e.session_id === s && !e.cache_hit && e.at >= since).length; }
}
