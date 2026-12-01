# API contracts

Deliverable 7. All JSON routes run on the Node runtime.

## Conventions

**Envelope:**
- Success: `{ ok: true, ...data }`.
- Failure: `{ ok: false, error, code, request_id }`.

**Headers:** every response carries `x-request-id`.

**Identity:** the user is taken from the verified session only (the Supabase auth cookie, or the local httpOnly cookie). **No route accepts a user id in its body or query.**

**Authorisation:** "owner" means the repository is scoped to the session user. Reads of others' rows return 404, and writes for others are refused.

**Validation:** Zod. Invalid input returns 400 `validation`.

**Error codes by status:**

| Status | Codes |
|---|---|
| 400 | `validation`, `profile_required` |
| 401 | `unauthorised` |
| 403 | `read_only`, `not_owner`, `forbidden` |
| 404 | `*_not_found` |
| 409 | `conflict`, `grading_in_progress`, `attempt_expired`, `passport_private`, `too_many_shares`, `no_open_question` |
| 429 | `rate_limited`, `llm_rate_limited` |
| 503 | `grading_delayed`, `seed_secret_missing`, `llm_*`, `billing_unconfigured`, `cron_unconfigured` |
| 500 | `internal` (message never leaks) |

**Rate limits** are per user, per server instance, per minute (best-effort; see READINESS.md).

## Assessment

| Method and path | Auth | Request | Response | Idempotency | Rate limit |
|---|---|---|---|---|---|
| `GET /assess/[taskId]` (page) | session | — | Issues or reuses an open attempt; renders `attemptId` and the visible seed. **Hidden seeds never leave the server.** | open attempt reused | — |
| `POST /api/sql/submit` | session, owner of attempt | `{ attemptId: uuid, sql: 1..20000 }` | `{ submissionId, replay }` | **attempt ID**: a graded attempt returns the same submission | 20/min |
| `POST /api/t3/submit` | session | `{ text: 20..3000, t2SubmissionId }` (must be the caller's T2) | `{ submissionId }` | — (atomic submission + evidence) | — |
| `POST /api/audit/submit` | session | `{ sql, marks[], explanations{}, hints_used[] }` | `{ submissionId }` | — (atomic) | — |
| `POST /api/taste/submit` | session | `{ taskId, answers?, sql? }` | `{ submissionId, grading }` | — (never evidence) | — |
| `POST /api/project/generate` | session | — | `{ projectId, taskId }` | — | — |

`/api/sql/submit` failure codes:
- `attempt_not_found` (404): not yours, or unknown.
- `grading_in_progress` (409).
- `attempt_expired` (409, after 24 h).
- `grading_delayed` (503): an infrastructure fault. The answer is saved and retried; resubmitting retries the stored answer.

## Viva

| Method and path | Auth | Request | Response | Notes |
|---|---|---|---|---|
| `POST /api/viva/start` | session, owner of submission | `{ submissionId }` | `{ vivaId }` | One open viva per submission (unique index) |
| `POST /api/viva/[id]/question` | session, owner | — | Streamed text, then `\u0000` + JSON(turn) | Template fallback without an LLM |
| `POST /api/viva/[id]/answer` | session, owner | `{ answer: 5..2000 }` | `{ turn, result }` | The last turn records result + L3 evidence atomically; a repeat is a no-op |

## Profile, roadmap, market

| Method and path | Auth | Request | Response |
|---|---|---|---|
| `POST /api/profile` | session | Profile fields (Zod; `target_role` enum; claims filtered to taxonomy IDs) | `{ profile }`; 409 if the handle is taken |
| `POST /api/profile/parse` | none (read) | `{ text: 3..400 }` | `{ parsed }` |
| `POST /api/roadmap/regenerate` | session | — | `{ id, reason }` |
| `POST /api/market/paste` | none (read); LLM calls count toward the session limit | `{ text: 80..15000, role }` | Extraction + comparison |
| `POST /api/ai/check` | none (read) | — | `{ result }` |

## Passport

| Method and path | Auth | Request | Response | Notes |
|---|---|---|---|---|
| `POST /api/passport/toggle` | session | `{ public: boolean }` | `{ public, handle }` | Master consent; logs `public_enabled` / `public_disabled` |
| `GET /api/passport/share` | session | — | `{ shares[] }` | Never returns tokens or hashes |
| `POST /api/passport/share` | session | `{ label?, expiresInDays?: 1..365 }` | 201 `{ share, path: "/p/<token>" }` | Token shown once; 409 `passport_private` / `too_many_shares` (20); 10/min |
| `DELETE /api/passport/share` | session, owner | `{ shareId, reason? }` | `{ share }` | Idempotent |
| `GET /passport/[handle]` (page) | public if consent is on; owner always | — | Results only for non-owners (no raw answers) | — |
| `GET /p/[token]` (page) | token | — | Results only, or "not found / revoked / expired / not shared" | Logs viewed and denied events; 30/min per IP |

## Account and data rights

| Method and path | Auth | Request | Response | Notes |
|---|---|---|---|---|
| `GET /api/me/export` | session (not demo) | — | JSON attachment of all the user's data | 5/min |
| `POST /api/me/erase` | session (not demo) | `{ confirm: "DELETE MY DATA" }` | `{ erased: counts }` | Irreversible; payments kept unlinked; deletes the auth user; 3/min |
| `POST /api/session/email` | Supabase session | `{ email, mode: link \| signin }` | `{ ok }` | Supabase mode only |
| `POST /api/session/restore` | none | `{ key: uuid }` | `{ ok }` | Local mode only (development); refuses the demo id |
| `POST`, `DELETE /api/session/demo` | none | — | Sets or clears the read-only demo cookie | — |
| `POST /api/session/signout` | session | — | `{ ok }` | — |

## Machine endpoints (no user session)

| Method and path | Auth | Behaviour |
|---|---|---|
| `POST /api/billing/razorpay/webhook` | HMAC-SHA256 of the raw body in `X-Razorpay-Signature` with `RAZORPAY_WEBHOOK_SECRET` | 200 processed, ignored or duplicate · 401 bad signature (not stored) · 400 bad JSON · 413 over 256 KB · 500 failed (Razorpay retries) · 503 unconfigured. Deduplicated by `X-Razorpay-Event-Id` (body hash fallback). |
| `GET /api/jobs/drain` | `Authorization: Bearer <CRON_SECRET>` (constant-time) | Sweeps stuck attempts, runs due jobs within 45 s; `?status=dead\|failed` lists jobs. 401 / 503 when unconfigured. |
