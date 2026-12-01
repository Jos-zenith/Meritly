/**
 * Shared HTTP client for provider adapters: timeout, retry with backoff on
 * retryable failures, a minimum interval between requests (rate limit),
 * an optional on-disk response cache, and classified errors.
 *
 * Credentials never enter the cache key or logs: callers pass them through
 * `secretParams` / `headers`, which are stripped from the recorded URL.
 * Used only by offline ingestion scripts, never by page requests.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type ProviderErrorKind = "unconfigured" | "auth" | "rate_limited" | "timeout" | "network" | "server" | "client" | "invalid_response";

export class ProviderError extends Error {
  constructor(public provider: string, public kind: ProviderErrorKind, message: string, public status?: number) {
    super(`[${provider}] ${kind}: ${message}`);
  }
  get retryable() { return this.kind === "rate_limited" || this.kind === "timeout" || this.kind === "network" || this.kind === "server"; }
}

export interface RequestLog {
  provider: string;
  url: string;
  status: number | null;
  ok: boolean;
  cache: "hit" | "miss" | "off";
  attempts: number;
  ms: number;
  error?: string;
  at: string;
  /** when the body was fetched from the network (for a cache hit: the original fetch time) */
  fetched_at: string;
}

export interface HttpOptions {
  provider: string;
  timeoutMs?: number;
  retries?: number;
  /** minimum milliseconds between two network requests from this client */
  minIntervalMs?: number;
  /** directory for cached JSON responses; omit to disable */
  cacheDir?: string;
  cacheTtlMs?: number;
  /** injectable for tests */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class ProviderHttp {
  readonly log: RequestLog[] = [];
  private last = 0;
  private o: Required<Omit<HttpOptions, "cacheDir">> & { cacheDir?: string };

  constructor(opts: HttpOptions) {
    this.o = {
      timeoutMs: 20_000, retries: 3, minIntervalMs: 250, cacheTtlMs: 7 * 86_400_000,
      fetchImpl: globalThis.fetch.bind(globalThis), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now(),
      ...opts,
    };
  }

  private cachePath(key: string) {
    return this.o.cacheDir ? path.join(this.o.cacheDir, crypto.createHash("sha256").update(key).digest("hex").slice(0, 32) + ".json") : null;
  }

  /**
   * GET JSON. `url` must not contain secrets; `secretParams` are appended only
   * for the network call. Returns parsed JSON or throws ProviderError.
   */
  async getJson<T = unknown>(url: string, init: { headers?: Record<string, string>; secretParams?: Record<string, string>; cache?: boolean } = {}): Promise<T> {
    const started = this.o.now();
    const cp = init.cache === false ? null : this.cachePath(url);
    if (cp && fs.existsSync(cp)) {
      const c = JSON.parse(fs.readFileSync(cp, "utf8")) as { at: number; body: T };
      if (this.o.now() - c.at < this.o.cacheTtlMs) {
        this.log.push({ provider: this.o.provider, url, status: 200, ok: true, cache: "hit", attempts: 0, ms: 0, at: new Date(this.o.now()).toISOString(), fetched_at: new Date(c.at).toISOString() });
        return c.body;
      }
    }
    const full = new URL(url);
    for (const [k, v] of Object.entries(init.secretParams ?? {})) full.searchParams.set(k, v);

    let attempt = 0;
    let lastErr: ProviderError | null = null;
    while (attempt <= this.o.retries) {
      attempt++;
      const wait = this.last + this.o.minIntervalMs - this.o.now();
      if (wait > 0) await this.o.sleep(wait);
      this.last = this.o.now();
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs);
      let status: number | null = null;
      try {
        const res = await this.o.fetchImpl(full.toString(), { headers: { accept: "application/json", ...(init.headers ?? {}) }, signal: ctl.signal });
        status = res.status;
        if (res.status === 401 || res.status === 403) throw new ProviderError(this.o.provider, "auth", `HTTP ${res.status}`, res.status);
        if (res.status === 429) throw new ProviderError(this.o.provider, "rate_limited", "HTTP 429", 429);
        if (res.status >= 500) throw new ProviderError(this.o.provider, "server", `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
        if (res.status >= 400) throw new ProviderError(this.o.provider, "client", `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
        let body: T;
        try { body = (await res.json()) as T; } catch { throw new ProviderError(this.o.provider, "invalid_response", "response is not JSON", res.status); }
        if (cp) { fs.mkdirSync(path.dirname(cp), { recursive: true }); fs.writeFileSync(cp, JSON.stringify({ at: this.o.now(), url, body })); }
        this.log.push({ provider: this.o.provider, url, status, ok: true, cache: cp ? "miss" : "off", attempts: attempt, ms: this.o.now() - started, at: new Date(this.o.now()).toISOString(), fetched_at: new Date(this.o.now()).toISOString() });
        return body;
      } catch (e) {
        lastErr = e instanceof ProviderError ? e
          : (e as Error).name === "AbortError" ? new ProviderError(this.o.provider, "timeout", `no response in ${this.o.timeoutMs} ms`)
          : new ProviderError(this.o.provider, "network", (e as Error).message);
        if (!lastErr.retryable || attempt > this.o.retries) break;
        // Exponential backoff: 1 s, 2 s, 4 s (x3 after a 429).
        await this.o.sleep(1000 * 2 ** (attempt - 1) * (lastErr.kind === "rate_limited" ? 3 : 1));
      } finally {
        clearTimeout(timer);
      }
    }
    this.log.push({ provider: this.o.provider, url, status: lastErr?.status ?? null, ok: false, cache: cp ? "miss" : "off", attempts: attempt, ms: this.o.now() - started, error: lastErr?.message, at: new Date(this.o.now()).toISOString(), fetched_at: new Date(this.o.now()).toISOString() });
    throw lastErr!;
  }
}
