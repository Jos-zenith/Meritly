/**
 * Supabase repository. `client` is either a user-scoped client (RLS enforces
 * own-rows-only) or the service-role client (seed script, demo read-only view,
 * public passport after the passport_public check).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EvidenceRow } from "@/lib/engine/types";
import type { CallLogEntry, LlmStore } from "@/lib/llm/store";
import type { Repo } from "./repo";
import type { NewEvidence, Profile, RoadmapRow, Submission, VivaSession } from "./types";

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(`supabase: ${r.error.message}`);
  return r.data as T;
}

export class SupabaseRepo implements Repo {
  constructor(private db: SupabaseClient) {}

  async getProfile(id: string) { return must(await this.db.from("profiles").select("*").eq("id", id).maybeSingle()) as Profile | null; }
  async getProfileByHandle(h: string) { return must(await this.db.from("profiles").select("*").eq("handle", h).maybeSingle()) as Profile | null; }
  async upsertProfile(p: Profile) { return must(await this.db.from("profiles").upsert(p).select().single()) as Profile; }

  async insertSubmission(s: Omit<Submission, "id" | "created_at"> & { id?: string; created_at?: string }) {
    return must(await this.db.from("submissions").insert(s).select().single()) as Submission;
  }
  async updateSubmission(id: string, patch: Partial<Pick<Submission, "grading" | "meta">>) { must(await this.db.from("submissions").update(patch).eq("id", id)); }
  async getSubmission(id: string) { return must(await this.db.from("submissions").select("*").eq("id", id).maybeSingle()) as Submission | null; }
  async listSubmissions(userId: string) { return must(await this.db.from("submissions").select("*").eq("user_id", userId).order("created_at", { ascending: false })) as Submission[]; }

  async appendEvidence(userId: string, rows: NewEvidence[]) {
    if (!rows.length) return [];
    return must(await this.db.from("evidence").insert(rows.map((r) => ({ ...r, user_id: userId }))).select()) as EvidenceRow[];
  }
  async listEvidence(userId: string) { return must(await this.db.from("evidence").select("*").eq("user_id", userId)) as EvidenceRow[]; }

  async createViva(v: Omit<VivaSession, "id" | "created_at">) { return must(await this.db.from("viva_sessions").insert(v).select().single()) as VivaSession; }
  async updateViva(id: string, patch: Partial<Pick<VivaSession, "turns" | "result">>) { must(await this.db.from("viva_sessions").update(patch).eq("id", id)); }
  async getViva(id: string) { return must(await this.db.from("viva_sessions").select("*").eq("id", id).maybeSingle()) as VivaSession | null; }
  async listVivas(userId: string) { return must(await this.db.from("viva_sessions").select("*").eq("user_id", userId)) as VivaSession[]; }

  async insertRoadmap(r: Omit<RoadmapRow, "id">) { return must(await this.db.from("roadmaps").insert(r).select().single()) as RoadmapRow; }
  async latestRoadmap(userId: string) {
    return must(await this.db.from("roadmaps").select("*").eq("user_id", userId).order("generated_at", { ascending: false }).limit(1).maybeSingle()) as RoadmapRow | null;
  }
}

/** LLM cache/log in Postgres (service role: llm_cache has no public policies). */
export class SupabaseLlmStore implements LlmStore {
  constructor(private admin: SupabaseClient) {}
  async getCache(key: string) {
    const r = await this.admin.from("llm_cache").select("response").eq("key", key).maybeSingle();
    return r.data?.response ?? null;
  }
  async setCache(key: string, response: unknown, model: string) { await this.admin.from("llm_cache").upsert({ key, response, model }); }
  async logCall(e: CallLogEntry) {
    const { session_id, ...rest } = e;
    await this.admin.from("llm_calls").insert({ ...rest, session_id: /^[0-9a-f-]{36}$/.test(session_id ?? "") ? session_id : null });
  }
  async countCalls(sessionId: string, since: string) {
    const r = await this.admin.from("llm_calls").select("id", { count: "exact", head: true }).eq("session_id", sessionId).eq("cache_hit", false).gte("at", since);
    return r.count ?? 0;
  }
}
