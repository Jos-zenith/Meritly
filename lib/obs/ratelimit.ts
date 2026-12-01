/**
 * Best-effort fixed-window rate limiter, per server instance (no shared store).
 * Serverless instances do not share memory, so this bounds abuse per instance only; the durable
 * limits are the LLM per-session limit (llm_calls) and single-use attempts. A shared limiter
 * (Postgres or an edge KV) is listed in docs/backend/PRODUCTION_READINESS.md.
 */
const windows = new Map<string, { start: number; count: number }>();

export function allow(key: string, limit: number, windowMs = 60_000, now = Date.now()): boolean {
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
    return true;
  }
  w.count++;
  return w.count <= limit;
}

export const resetRateLimits = () => windows.clear();
