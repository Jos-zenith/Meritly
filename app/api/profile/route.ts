import { z } from "zod/v4";
import { fail, handler, ok } from "@/lib/api";
import { rowsFromClaims } from "@/lib/engine/evidence";
import { claimedCompetencies } from "@/lib/engine/graph";
import { taxonomy } from "@/lib/services/market";
import { ROLES } from "@/lib/market/types";

export const runtime = "nodejs";

const Body = z.object({
  display_name: z.string().max(60).optional().nullable(),
  handle: z.string().regex(/^[a-z0-9-]{3,30}$/).optional(),
  education: z.string().max(80).nullable(),
  year: z.number().int().min(1).max(6).nullable(),
  interests: z.array(z.string().max(40)).max(8),
  claimed_skills: z.array(z.string()).max(20),
  hours_per_week: z.number().int().min(2).max(40),
  target_weeks: z.number().int().min(2).max(26).nullable(),
  target_role: z.enum(ROLES).nullable(),
  passport_public: z.boolean().optional(),
});

const randomHandle = () => `student-${Math.random().toString(36).slice(2, 8)}`;

export const POST = handler(Body, async ({ body, viewer, repo }) => {
  const known = new Set(taxonomy.skills.map((s) => s.id));
  const claimed = body.claimed_skills.filter((s) => known.has(s));
  const existing = await repo.getProfile(viewer.userId!);
  const profile = {
    id: viewer.userId!,
    handle: body.handle ?? existing?.handle ?? randomHandle(),
    display_name: body.display_name ?? existing?.display_name ?? null,
    education: body.education,
    year: body.year,
    interests: body.interests,
    claimed_skills: claimed,
    hours_per_week: body.hours_per_week,
    target_weeks: body.target_weeks,
    target_role: body.target_role,
    passport_public: body.passport_public ?? existing?.passport_public ?? false,
    is_demo: false,
    created_at: existing?.created_at ?? new Date().toISOString(),
  };
  try {
    await repo.upsertProfile(profile);
  } catch (e) {
    if (String(e).includes("handle")) return fail("That handle is taken.", 409);
    throw e;
  }
  // Claims are recorded as L0 (display only) — they never raise a level.
  const prevClaims = new Set(claimedCompetencies(existing?.claimed_skills ?? [], taxonomy));
  const newClaims = claimedCompetencies(claimed, taxonomy).filter((c) => !prevClaims.has(c));
  if (newClaims.length) await repo.appendEvidence(profile.id, rowsFromClaims(newClaims, new Date().toISOString()));
  return ok({ profile });
});
