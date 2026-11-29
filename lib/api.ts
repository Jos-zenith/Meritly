import "server-only";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod/v4";
import { getViewer, repoFor, Viewer } from "@/lib/db";
import type { Repo } from "@/lib/db/repo";
import type { Profile } from "@/lib/db/types";
import { Forbidden } from "@/lib/services/actions";
import { LlmUnavailable } from "@/lib/llm/client";

export const ok = (data: unknown, init?: number) => NextResponse.json({ ok: true, ...((data as object) ?? {}) }, { status: init ?? 200 });
export const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

/** Wrap a handler: Zod-validate the body, resolve the viewer/repo, map errors to friendly JSON. */
export function handler<S extends z.ZodType>(schema: S | null, fn: (ctx: { body: z.infer<S>; viewer: Viewer; repo: Repo }) => Promise<Response>, opts: { write?: boolean } = { write: true }) {
  return async (req: Request) => {
    try {
      const viewer = await getViewer();
      if (opts.write !== false && (viewer.readOnly || !viewer.userId)) return fail("This is the read-only demo account. Exit the demo to submit your own work.", 403);
      let body = {} as z.infer<S>;
      if (schema) {
        const raw = await req.json().catch(() => null);
        const parsed = schema.safeParse(raw);
        if (!parsed.success) return fail(`Invalid request: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
        body = parsed.data;
      }
      return await fn({ body, viewer, repo: await repoFor(viewer) });
    } catch (e) {
      if (e instanceof Forbidden) return fail(e.message, 403);
      if (e instanceof LlmUnavailable) return fail(e.message, e.reason === "rate_limited" ? 429 : 503);
      console.error(e);
      return fail(e instanceof Error ? e.message : "Something went wrong.", 500);
    }
  };
}

export async function requireProfile(repo: Repo, viewer: Viewer): Promise<Profile> {
  const p = viewer.userId ? await repo.getProfile(viewer.userId) : null;
  if (!p) throw new Error("Create your profile first (onboarding).");
  return p;
}

// ---- signed variant seeds (the page issues the seed; submit verifies it)
const secret = () => process.env.SEED_SECRET || "meritly-dev-seed-secret";
export const signSeed = (userId: string, seed: number) => crypto.createHmac("sha256", secret()).update(`${userId}:${seed}`).digest("hex").slice(0, 24);
export const verifySeed = (userId: string, seed: number, sig: string) => {
  const a = Buffer.from(signSeed(userId, seed)), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
