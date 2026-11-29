/**
 * Data access interface. Two backends:
 *  - Supabase (when NEXT_PUBLIC_SUPABASE_URL is set): Postgres + anonymous auth + RLS.
 *  - Local file store (.data/db.json): zero-config dev/demo mode, cookie session.
 * Engine code never touches the DB; route handlers go through this interface.
 */
import type { EvidenceRow } from "@/lib/engine/types";
import type { NewEvidence, Profile, RoadmapRow, Submission, VivaSession } from "./types";

export interface Repo {
  getProfile(userId: string): Promise<Profile | null>;
  getProfileByHandle(handle: string): Promise<Profile | null>;
  upsertProfile(p: Profile): Promise<Profile>;

  insertSubmission(s: Omit<Submission, "id" | "created_at"> & { id?: string; created_at?: string }): Promise<Submission>;
  updateSubmission(id: string, patch: Partial<Pick<Submission, "grading" | "meta">>): Promise<void>;
  getSubmission(id: string): Promise<Submission | null>;
  listSubmissions(userId: string): Promise<Submission[]>;

  /** Append-only. */
  appendEvidence(userId: string, rows: NewEvidence[]): Promise<EvidenceRow[]>;
  listEvidence(userId: string): Promise<EvidenceRow[]>;

  createViva(v: Omit<VivaSession, "id" | "created_at">): Promise<VivaSession>;
  updateViva(id: string, patch: Partial<Pick<VivaSession, "turns" | "result">>): Promise<void>;
  getViva(id: string): Promise<VivaSession | null>;
  listVivas(userId: string): Promise<VivaSession[]>;

  insertRoadmap(r: Omit<RoadmapRow, "id">): Promise<RoadmapRow>;
  latestRoadmap(userId: string): Promise<RoadmapRow | null>;
}

export const supabaseConfigured = () => !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
