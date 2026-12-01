/**
 * The student's current position for their target pathway, from the evidence engine
 * (lib/evidence/*, Persona 06). Recomputed from the append-only ledger and lifecycle events on
 * every request, with rule versions on every decision.
 *
 * `readiness` is the pathway readiness result (state + explanation, never a percentage).
 * `nodes` / `states` / `gaps` are the legacy shapes the roadmap scheduler consumes, derived from the
 * same engine.
 */
import "server-only";
import type { Repo } from "@/lib/db/repo";
import type { Profile } from "@/lib/db/types";
import type { Role } from "@/lib/market/types";
import { ROLES } from "@/lib/market/types";
import { studentEvidence } from "@/lib/evidence/service";

export const isRole = (r: string | null | undefined): r is Role => !!r && (ROLES as readonly string[]).includes(r);

export async function userState(repo: Repo, profile: Profile, roleOverride?: Role) {
  const role: Role = roleOverride ?? (isRole(profile.target_role) ? profile.target_role : "data_analyst");
  const ev = await studentEvidence(repo, profile, role);
  return { ...ev, role, readiness: ev.pathway };
}
