/**
 * Structured logging and error classification.
 *
 * One JSON line per event on stdout (Vercel collects it; a log drain can forward it).
 * Fields: ts, level, op, request_id, actor (user id, a pseudonymous UUID), entity, status,
 * duration_ms, error_class, provider, retry. Secrets and free text from students are never
 * logged: values under sensitive keys are replaced and strings are length-capped.
 */
import crypto from "node:crypto";

export type ErrorClass = "validation" | "unauthenticated" | "forbidden" | "not_found" | "conflict" | "rate_limited" | "provider" | "infrastructure" | "config" | "internal";

const STATUS: Record<ErrorClass, number> = { validation: 400, unauthenticated: 401, forbidden: 403, not_found: 404, conflict: 409, rate_limited: 429, provider: 503, infrastructure: 503, config: 503, internal: 500 };

/** An expected failure with a safe, user-facing message. Anything else is "internal". */
export class DomainError extends Error {
  constructor(public cls: ErrorClass, public code: string, message: string, public details?: Record<string, unknown>) {
    super(message);
  }
  get status() { return STATUS[this.cls]; }
}

const SENSITIVE = /(token|secret|password|authorization|cookie|api[_-]?key|app_key|signature|answer|text|sql|email)/i;

export function redact(v: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth]";
  if (typeof v === "string") return v.length > 300 ? v.slice(0, 300) + "…" : v;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => redact(x, depth + 1));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SENSITIVE.test(k) ? "[redacted]" : redact(x, depth + 1)]));
  return v;
}

export interface LogFields {
  op: string;
  request_id?: string;
  actor?: string | null;
  entity?: string;
  status?: string;
  duration_ms?: number;
  error_class?: ErrorClass;
  error?: string;
  provider?: string;
  retry?: number;
  [k: string]: unknown;
}

type Sink = (line: string) => void;
let sink: Sink = (l) => process.stdout.write(l + "\n");
/** Tests capture log lines here. */
export function setLogSink(s: Sink | null) { sink = s ?? ((l) => process.stdout.write(l + "\n")); }

export function log(level: "info" | "warn" | "error", f: LogFields) {
  if (process.env.MERITLY_LOG === "off") return;
  sink(JSON.stringify({ ts: new Date().toISOString(), level, ...(redact(f) as object) }));
}

export const newRequestId = () => crypto.randomUUID();

/** Accept a caller's request id only when it looks like one (no header injection into logs). */
export const requestIdFrom = (h: string | null) => (h && /^[A-Za-z0-9-]{8,64}$/.test(h) ? h : newRequestId());

/** Time an operation and log its outcome; rethrows. */
export async function traced<T>(f: LogFields, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  try {
    const out = await fn();
    log("info", { ...f, status: "ok", duration_ms: Date.now() - t0 });
    return out;
  } catch (e) {
    const cls = e instanceof DomainError ? e.cls : "internal";
    log(cls === "internal" || cls === "infrastructure" ? "error" : "warn", { ...f, status: "error", duration_ms: Date.now() - t0, error_class: cls, error: (e as Error).message });
    throw e;
  }
}
