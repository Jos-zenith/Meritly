/**
 * Local JSON-file repository (.data/db.json). Used when Supabase is not configured.
 * Survives reloads and server restarts; "re-login" works with the recovery key
 * shown on the profile page (the session id).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { EvidenceRow } from "@/lib/engine/types";
import type { CallLogEntry, LlmStore } from "@/lib/llm/store";
import type { Repo } from "./repo";
import type { NewEvidence, Profile, RoadmapRow, Submission, VivaSession } from "./types";

interface DB {
  profiles: Profile[];
  submissions: Submission[];
  evidence: EvidenceRow[];
  viva_sessions: VivaSession[];
  roadmaps: RoadmapRow[];
  llm_cache: Record<string, { response: unknown; model: string; created_at: string }>;
  llm_calls: CallLogEntry[];
}

const empty = (): DB => ({ profiles: [], submissions: [], evidence: [], viva_sessions: [], roadmaps: [], llm_cache: {}, llm_calls: [] });

// Vercel's filesystem is read-only except /tmp (non-persistent): production should use Supabase.
const dir = () => process.env.LOCAL_DB_DIR || (process.env.VERCEL ? "/tmp/.data" : path.join(process.cwd(), ".data"));
const file = () => path.join(dir(), "db.json");

let chain: Promise<unknown> = Promise.resolve();
function read(): DB {
  try { return { ...empty(), ...JSON.parse(fs.readFileSync(file(), "utf8")) }; } catch { return empty(); }
}
function write(db: DB) {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = file() + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, file());
}
/** Serialise read-modify-write cycles within this process. */
function tx<T>(fn: (db: DB) => T): Promise<T> {
  const run = chain.then(() => {
    const db = read();
    const out = fn(db);
    write(db);
    return out;
  });
  chain = run.catch(() => undefined);
  return run;
}

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

export class LocalRepo implements Repo {
  async getProfile(id: string) { return read().profiles.find((p) => p.id === id) ?? null; }
  async getProfileByHandle(h: string) { return read().profiles.find((p) => p.handle === h) ?? null; }
  async upsertProfile(p: Profile) {
    return tx((db) => {
      if (db.profiles.some((x) => x.handle === p.handle && x.id !== p.id)) throw new Error("handle_taken");
      db.profiles = [...db.profiles.filter((x) => x.id !== p.id), p];
      return p;
    });
  }

  async insertSubmission(s: Omit<Submission, "id" | "created_at"> & { id?: string; created_at?: string }) {
    return tx((db) => {
      const row: Submission = { ...s, id: s.id ?? uuid(), created_at: s.created_at ?? now() };
      db.submissions.push(row);
      return row;
    });
  }
  async updateSubmission(id: string, patch: Partial<Pick<Submission, "grading" | "meta">>) {
    await tx((db) => {
      const s = db.submissions.find((x) => x.id === id);
      if (s) Object.assign(s, patch);
    });
  }
  async getSubmission(id: string) { return read().submissions.find((s) => s.id === id) ?? null; }
  async listSubmissions(userId: string) { return read().submissions.filter((s) => s.user_id === userId).sort((a, b) => b.created_at.localeCompare(a.created_at)); }

  async appendEvidence(userId: string, rows: NewEvidence[]) {
    return tx((db) => {
      const out = rows.map((r) => ({ ...r, id: uuid(), user_id: userId }));
      db.evidence.push(...out);
      return out;
    });
  }
  async listEvidence(userId: string) { return read().evidence.filter((e) => e.user_id === userId); }

  async createViva(v: Omit<VivaSession, "id" | "created_at">) {
    return tx((db) => {
      const row = { ...v, id: uuid(), created_at: now() };
      db.viva_sessions.push(row);
      return row;
    });
  }
  async updateViva(id: string, patch: Partial<Pick<VivaSession, "turns" | "result">>) {
    await tx((db) => {
      const v = db.viva_sessions.find((x) => x.id === id);
      if (v) Object.assign(v, patch);
    });
  }
  async getViva(id: string) { return read().viva_sessions.find((v) => v.id === id) ?? null; }
  async listVivas(userId: string) { return read().viva_sessions.filter((v) => v.user_id === userId); }

  async insertRoadmap(r: Omit<RoadmapRow, "id">) {
    return tx((db) => {
      const row = { ...r, id: uuid() };
      db.roadmaps.push(row);
      return row;
    });
  }
  async latestRoadmap(userId: string) {
    return read().roadmaps.filter((r) => r.user_id === userId).sort((a, b) => b.generated_at.localeCompare(a.generated_at))[0] ?? null;
  }
}

/** LLM cache + call log in the same local file. */
export class LocalLlmStore implements LlmStore {
  async getCache(key: string) { return read().llm_cache[key]?.response ?? null; }
  async setCache(key: string, response: unknown, model: string) { await tx((db) => { db.llm_cache[key] = { response, model, created_at: now() }; }); }
  async logCall(e: CallLogEntry) { await tx((db) => { db.llm_calls.push(e); }); }
  async countCalls(sessionId: string, since: string) { return read().llm_calls.filter((c) => c.session_id === sessionId && !c.cache_hit && c.at >= since).length; }
}
