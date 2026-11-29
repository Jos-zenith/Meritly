/**
 * The student's current position: evidence states, gaps, readiness for their target role.
 * Everything here is recomputed from the append-only ledger on every request.
 */
import "server-only";
import { allStates } from "@/lib/engine/evidence";
import { gapList, readiness } from "@/lib/engine/gaps";
import { claimedCompetencies } from "@/lib/engine/graph";
import type { Repo } from "@/lib/db/repo";
import type { Profile } from "@/lib/db/types";
import type { Role } from "@/lib/market/types";
import { ROLES } from "@/lib/market/types";
import { roleNodes, taxonomy } from "./market";

export const isRole = (r: string | null | undefined): r is Role => !!r && (ROLES as readonly string[]).includes(r);

export async function userState(repo: Repo, profile: Profile, roleOverride?: Role) {
  const role: Role = roleOverride ?? (isRole(profile.target_role) ? profile.target_role : "data_analyst");
  const nodes = roleNodes(role);
  const ledger = await repo.listEvidence(profile.id);
  const claimed = claimedCompetencies(profile.claimed_skills, taxonomy);
  const states = allStates(ledger, nodes.map((n) => n.id), new Date(), claimed);
  const gaps = gapList(nodes, states);
  return { role, nodes, ledger, states, gaps, readiness: readiness(nodes, states) };
}
