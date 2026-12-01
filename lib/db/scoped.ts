/**
 * Request-scoped repository: the only Repo route handlers and pages receive for a viewer.
 *
 *   - reads by id return null when the row belongs to someone else (IDOR protection; in Supabase
 *     mode RLS already does this, in local mode this wrapper is the only barrier)
 *   - list reads for another user id return nothing
 *   - writes must target the session owner; a read-only session (demo, signed out) cannot write
 * Elevated, cross-user access (seed, public passport after its checks, workers, webhooks) uses
 * adminRepo()/opsStore() explicitly and never this wrapper.
 */
import { DomainError } from "@/lib/obs/log";
import type { Repo } from "./repo";
import type { NewEvidence, NewSubmission, Profile, RoadmapRow, VivaSession } from "./types";

export function ownerScoped(inner: Repo, owner: string | null, readOnly: boolean): Repo {
  const canWrite = (userId: string) => {
    if (readOnly || !owner) throw new DomainError("forbidden", "read_only", "This is a read-only session. Start your own session to submit work.");
    if (userId !== owner) throw new DomainError("forbidden", "not_owner", "You can only change your own data.");
  };
  const mine = <T extends { user_id: string } | null>(x: T): T | null => (x && x.user_id === owner ? x : null);
  const self = (userId: string) => userId === owner;

  return {
    getProfile: async (id) => (self(id) ? inner.getProfile(id) : null),
    getProfileByHandle: async (h) => { const p = await inner.getProfileByHandle(h); return p && p.id === owner ? p : null; },
    upsertProfile: async (p: Profile) => { canWrite(p.id); return inner.upsertProfile(p); },

    insertSubmission: async (s: NewSubmission & { id?: string; created_at?: string }) => { canWrite(s.user_id); return inner.insertSubmission(s); },
    updateSubmission: async (id, patch) => { const s = mine(await inner.getSubmission(id)); if (!s) throw new DomainError("not_found", "submission_not_found", "Submission not found."); canWrite(s.user_id); return inner.updateSubmission(id, patch); },
    getSubmission: async (id) => mine(await inner.getSubmission(id)),
    listSubmissions: async (u) => (self(u) ? inner.listSubmissions(u) : []),

    appendEvidence: async (u, rows: NewEvidence[]) => { canWrite(u); return inner.appendEvidence(u, rows); },
    listEvidence: async (u) => (self(u) ? inner.listEvidence(u) : []),
    recordSubmission: async (o, a, s, e) => { canWrite(o); return inner.recordSubmission(o, a, s, e); },

    createAttempt: async (a) => { canWrite(a.user_id); return inner.createAttempt(a); },
    getAttempt: async (id) => mine(await inner.getAttempt(id)),
    findOpenAttempt: async (u, t, p, now) => (self(u) ? inner.findOpenAttempt(u, t, p, now) : null),
    beginGrading: async (id, o, ans, sha, gv, now) => { canWrite(o); return inner.beginGrading(id, o, ans, sha, gv, now); },
    resumeGrading: async (id, stale, now) => { const a = mine(await inner.getAttempt(id)); if (!a) return null; canWrite(a.user_id); return inner.resumeGrading(id, stale, now); },
    markGradingFailed: async (id, err, now) => { const a = mine(await inner.getAttempt(id)); if (!a) return; canWrite(a.user_id); return inner.markGradingFailed(id, err, now); },
    queueAttempt: async (id, o, ans, sha, now) => { canWrite(o); return inner.queueAttempt(id, o, ans, sha, now); },
    requeueAttempt: async (id, o, now) => { canWrite(o); return inner.requeueAttempt(id, o, now); },
    startExecution: async () => { throw new DomainError("forbidden", "elevated_only", "Execution is started by the worker only."); },
    saveExecutionState: async () => { throw new DomainError("forbidden", "elevated_only", "Execution state is written by the worker only."); },
    recordGraded: async (o, a, s, e, r) => { canWrite(o); return inner.recordGraded(o, a, s, e, r); },

    listEvidenceEvents: async (u) => (self(u) ? inner.listEvidenceEvents(u) : []),
    appendEvidenceEvent: async () => { throw new DomainError("forbidden", "elevated_only", "Evidence status changes are made by reviewers and operators only."); },
    insertAiEvaluation: async (e) => { canWrite(e.user_id); return inner.insertAiEvaluation(e); },
    listAiEvaluations: async (u, t) => (self(u) ? inner.listAiEvaluations(u, t) : []),
    createViva: async (v: Omit<VivaSession, "id" | "created_at">) => { canWrite(v.user_id); return inner.createViva(v); },
    updateViva: async (id, patch) => { const v = mine(await inner.getViva(id)); if (!v) throw new DomainError("not_found", "viva_not_found", "Viva not found."); canWrite(v.user_id); return inner.updateViva(id, patch); },
    finishViva: async (o, id, t, r, e) => { canWrite(o); return inner.finishViva(o, id, t, r, e); },
    getViva: async (id) => mine(await inner.getViva(id)),
    listVivas: async (u) => (self(u) ? inner.listVivas(u) : []),

    insertRoadmap: async (r: Omit<RoadmapRow, "id">) => { canWrite(r.user_id); return inner.insertRoadmap(r); },
    latestRoadmap: async (u) => (self(u) ? inner.latestRoadmap(u) : null),
    listRoadmaps: async (u) => (self(u) ? inner.listRoadmaps(u) : []),

    createShare: async (s) => { canWrite(s.user_id); return inner.createShare(s); },
    listShares: async (u) => (self(u) ? inner.listShares(u) : []),
    getShareByHash: async (h) => mine(await inner.getShareByHash(h)),
    revokeShare: async (id, o, reason, now) => { canWrite(o); return inner.revokeShare(id, o, reason, now); },
    recordShareView: async () => { throw new DomainError("forbidden", "elevated_only", "Share views are recorded by the public passport route only."); },
    logPassportEvent: async (u, ev, sid) => { canWrite(u); return inner.logPassportEvent(u, ev, sid); },

    activeEntitlements: async (u, now) => (self(u) ? inner.activeEntitlements(u, now) : []),
    exportUser: async (u) => { if (!self(u)) throw new DomainError("forbidden", "not_owner", "You can only export your own data."); return inner.exportUser(u); },
    eraseUser: async (u) => { canWrite(u); return inner.eraseUser(u); },
  };
}
