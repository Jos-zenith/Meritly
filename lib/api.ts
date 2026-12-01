import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod/v4";
import { getViewer, repoFor, Viewer } from "@/lib/db";
import type { Repo } from "@/lib/db/repo";
import type { Profile } from "@/lib/db/types";
import { DbError } from "@/lib/db/supabase";
import { StoreError } from "@/lib/db/local";
import { LlmUnavailable } from "@/lib/llm/client";
import { DomainError, log, requestIdFrom } from "@/lib/obs/log";
import { allow } from "@/lib/obs/ratelimit";

/**
 * Response envelope (every JSON route):
 *   success  { ok: true, ...data }                         + x-request-id header
 *   failure  { ok: false, error, code, request_id }        + matching HTTP status
 * `error` is always safe to show. Internal errors never leak messages or stack traces;
 * the request id links the response to the structured log line.
 */
export const ok = (data: unknown, init?: number) => NextResponse.json({ ok: true, ...((data as object) ?? {}) }, { status: init ?? 200 });
export const fail = (error: string, status = 400, code = "bad_request", requestId?: string) => NextResponse.json({ ok: false, error, code, ...(requestId ? { request_id: requestId } : {}) }, { status });

/** Map any thrown value to a safe DomainError. */
export function normaliseError(e: unknown): DomainError {
  if (e instanceof DomainError) return e;
  if (e instanceof LlmUnavailable) return new DomainError(e.reason === "rate_limited" ? "rate_limited" : "provider", `llm_${e.reason}`, e.message);
  if (e instanceof StoreError || e instanceof DbError) {
    if (e.code === "attempt_not_found" || e.code === "viva_not_found") return new DomainError("not_found", e.code, "Not found.");
    if (e.code === "attempt_state") return new DomainError("conflict", e.code, "This attempt is not in a state that can be graded.");
    if (e.code === "unique_violation") return new DomainError("conflict", e.code, "That already exists.");
    if (e.code === "forbidden" || e.code === "read_only") return new DomainError("forbidden", e.code, "You can't change this.");
    if (e.code === "config") return new DomainError("config", e.code, "The server is not configured for this operation.");
  }
  return new DomainError("internal", "internal", "Something went wrong on our side. Please try again.");
}

/** Largest accepted JSON body. The biggest legitimate payload is a 64 KB code submission (~130 KB escaped). */
export const MAX_BODY_BYTES = 512 * 1024;

export class BodyTooLarge extends Error {}

/**
 * Read and parse a JSON body without buffering more than `max` bytes (QA-003). A declared
 * Content-Length over the limit is refused before reading; a missing or false one is enforced
 * while streaming. Returns null for an empty or malformed body.
 */
export async function readJson(req: Request, max = MAX_BODY_BYTES): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > max) throw new BodyTooLarge();
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => undefined); throw new BodyTooLarge(); }
    chunks.push(value);
  }
  if (!size) return null;
  const buf = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { buf.set(c, at); at += c.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { return null; }
}

/** Client address for abuse limits. On Vercel the platform sets x-forwarded-for / x-real-ip itself. */
export const clientIp = (req: Request) => req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

/** An address may make this many times a route's per-user limit (shared networks: campus Wi-Fi, NAT). */
const IP_LIMIT_FACTOR = 5;

export interface HandlerCtx<B> { body: B; viewer: Viewer; repo: Repo; requestId: string; req: Request }

/**
 * Wrap a route: request id, Zod-validated body, verified viewer, owner-scoped repo, optional
 * per-user rate limit, one structured log line, normalised errors.
 */
export function handler<S extends z.ZodType>(schema: S | null, fn: (ctx: HandlerCtx<z.infer<S>>) => Promise<Response>, opts: { write?: boolean; op?: string; rateLimit?: { limit: number; windowMs?: number } } = { write: true }) {
  return async (req: Request) => {
    const requestId = requestIdFrom(req.headers.get("x-request-id"));
    const op = opts.op ?? `${req.method} ${new URL(req.url).pathname}`;
    const t0 = Date.now();
    let actor: string | null = null;
    const done = (res: Response, extra: Record<string, unknown> = {}) => {
      res.headers.set("x-request-id", requestId);
      log(res.status >= 500 ? "error" : res.status >= 400 ? "warn" : "info", { op, request_id: requestId, actor, status: String(res.status), duration_ms: Date.now() - t0, ...extra });
      return res;
    };
    try {
      const viewer = await getViewer();
      actor = viewer.userId;
      if (opts.write !== false && (viewer.readOnly || !viewer.userId)) return done(fail("This is the read-only demo account. Exit the demo to submit your own work.", 403, "read_only", requestId));
      // Per user, and per client address (QA-001): in local mode a request without cookies gets a
      // fresh user id from middleware, so a per-user limit alone is bypassed by dropping cookies.
      if (opts.rateLimit && (
        !allow(`${op}:${viewer.userId ?? "anon"}`, opts.rateLimit.limit, opts.rateLimit.windowMs) ||
        !allow(`${op}:ip:${clientIp(req)}`, opts.rateLimit.limit * IP_LIMIT_FACTOR, opts.rateLimit.windowMs)
      )) {
        return done(fail("Too many requests. Please wait a minute and try again.", 429, "rate_limited", requestId));
      }
      let body = {} as z.infer<S>;
      if (schema) {
        let raw: unknown;
        try { raw = await readJson(req); } catch (e) {
          if (e instanceof BodyTooLarge) return done(fail(`Request body is larger than ${MAX_BODY_BYTES / 1024} KB.`, 413, "too_large", requestId));
          throw e;
        }
        const parsed = schema.safeParse(raw);
        if (!parsed.success) return done(fail(`Invalid request: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, 400, "validation", requestId));
        body = parsed.data;
      }
      return done(await fn({ body, viewer, repo: await repoFor(viewer), requestId, req }));
    } catch (e) {
      const d = normaliseError(e);
      return done(fail(d.message, d.status, d.code, requestId), { error_class: d.cls, error: d.cls === "internal" ? (e as Error)?.message : d.code });
    }
  };
}

export async function requireProfile(repo: Repo, viewer: Viewer): Promise<Profile> {
  const p = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!p) throw new DomainError("validation", "profile_required", "Create your profile first (onboarding).");
  return p;
}
