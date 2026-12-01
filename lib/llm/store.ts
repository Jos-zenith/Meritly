/**
 * Persistence used by the LLM router: response cache, call log, rate-limit counts.
 * The app installs a DB-backed store (lib/db); scripts and tests use the file store.
 */
import fs from "node:fs";
import path from "node:path";
import type { CallType } from "./config";

export interface CallLogEntry {
  call_type: CallType;
  model: string;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_hit: boolean;
  ok: boolean;
  fallback: boolean;
  session_id: string | null;
  at: string;
  /** added by Persona 05 (migration 0005); optional so older rows still type-check */
  provider?: string;
  prompt_version?: string;
  /** null = ok; schema | semantic | refusal | truncated | provider */
  error_class?: string | null;
  cost_usd?: number | null;
}

export interface LlmStore {
  getCache(key: string): Promise<unknown | null>;
  setCache(key: string, response: unknown, model: string): Promise<void>;
  logCall(e: CallLogEntry): Promise<void>;
  /** Non-cached calls by this session since `sinceIso`. */
  countCalls(sessionId: string, sinceIso: string): Promise<number>;
}

export class FileLlmStore implements LlmStore {
  private cache: Record<string, { response: unknown; model: string; created_at: string }> | null = null;
  constructor(private dir = process.env.LLM_STORE_DIR || path.join(process.cwd(), ".data")) {}
  private get cacheFile() { return path.join(this.dir, "llm-cache.json"); }
  private get logFile() { return path.join(this.dir, "llm-calls.jsonl"); }
  private load() {
    if (this.cache) return this.cache;
    try { this.cache = JSON.parse(fs.readFileSync(this.cacheFile, "utf8")); } catch { this.cache = {}; }
    return this.cache!;
  }
  async getCache(key: string) { return this.load()[key]?.response ?? null; }
  async setCache(key: string, response: unknown, model: string) {
    const c = this.load();
    c[key] = { response, model, created_at: new Date().toISOString() };
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.cacheFile, JSON.stringify(c));
  }
  async logCall(e: CallLogEntry) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.appendFileSync(this.logFile, JSON.stringify(e) + "\n");
  }
  async countCalls(sessionId: string, sinceIso: string) {
    try {
      return fs.readFileSync(this.logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as CallLogEntry)
        .filter((e) => e.session_id === sessionId && !e.cache_hit && e.at >= sinceIso).length;
    } catch { return 0; }
  }
}

let current: LlmStore | null = null;
export const setLlmStore = (s: LlmStore) => { current = s; };
export const llmStore = (): LlmStore => (current ??= new FileLlmStore());
