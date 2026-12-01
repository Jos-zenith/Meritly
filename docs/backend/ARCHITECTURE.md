# Backend architecture

Deliverables 3 (domain data model), 6 (service architecture), 8 (provider framework), 9 (durable workflows), 10 (idempotent operations) and 11 (errors and observability).

## Domain data model

```
auth.users 1─1 profiles ─┬─< submissions ─< evidence (append-only)
                         │        ▲  ▲
                         ├─< assessment_attempts (submission_id 1─1, project_id → submissions)
                         ├─< viva_sessions (one open per submission) ── submission
                         ├─< roadmaps (immutable versions)
                         ├─< passport_shares ─< passport_events (audit)
                         ├─< entitlements ── source_ref → payments.provider_payment_id
                         └─< payments (user_id SET NULL on erasure) ── payment_events (deduped)
jobs (durable queue) · erasure_log (hash only) · llm_cache · llm_calls
market (0002, files today): competencies · competency_aliases · external_concepts · concept_mappings
                           ingestion_runs · raw_postings → job_postings → posting_skills → market_snapshots_v2
```

Design choices:
- **No new table duplicates an existing concept.** `submissions` stays the graded artefact. `assessment_attempts` is the session that leads to one.
- **Evidence history is never overwritten.** Each assessment appends rows. Current state is computed (`lib/engine/evidence.ts`).
- **Payments and access are separate.** `payments` records money. `entitlements` records access, keyed to the payment that granted it, so a refund revokes exactly that access.
- **Explicit status models** instead of booleans:

| Entity | States |
|---|---|
| Attempt | `issued` → `grading` → `graded` · `grading` → `grading_failed` → `grading` |
| Job | `queued` → `running` → `succeeded` · `running` → `failed` → `running` · `running` → `dead` (dead-letter) |
| Payment event | `received` → `processed` \| `ignored` \| `failed` (a failed event is reprocessed on redelivery) |
| Payment | `captured` → `refunded` (never back) |
| Share | active → revoked (timestamp) \| expired (time) |

## Service layer

| Module | Responsibility |
|---|---|
| `lib/api.ts` | Route wrapper: request ID, Zod validation, verified viewer, owner-scoped repo, rate limit, one log line per request, safe errors |
| `lib/db/index.ts` | Identity from the verified session only. `repoFor(viewer)` gives a scoped repo. `adminRepo()` and `opsStore()` are elevated and audited. |
| `lib/db/scoped.ts` | Ownership enforcement: by-ID reads of others return null; writes for others are refused; read-only sessions write nothing |
| `lib/db/supabase.ts` | Reads through the RLS client; writes through the service role bound to `owner`; RPCs `record_submission`, `finish_viva`, `claim_jobs`, `complete_job`, `fail_job`, `erase_user` |
| `lib/db/local.ts` | The same contracts on a JSON file (dev and tests). Serialised read-modify-write (atomic). Refuses production. |
| `lib/services/attempts.ts` | Attempt lifecycle, hidden seeds, grading, failure classification, retries |
| `lib/services/actions.ts` | T3 writing, AI audit, viva, roadmap, projects. Graded writes go through `recordSubmission` and `finishViva`. |
| `lib/services/passport.ts` | Share tokens, revocation, public resolution, audit events |
| `lib/services/billing.ts` | Webhook verification, deduplication, validation, payment → entitlement transitions, `can()` |
| `lib/jobs/runner.ts`, `lib/jobs/handlers.ts` | Durable job execution and the stuck-attempt sweep |
| `lib/obs/log.ts`, `lib/obs/ratelimit.ts` | Structured logs with redaction, error classes, per-instance rate limits |

Existing modules (engine, grader, market, intel) are unchanged except as listed in READINESS.md. No service wraps trivial queries.

## Atomic and idempotent operations

| Operation | Atomicity | Idempotency key | Replay behaviour |
|---|---|---|---|
| Assessment completion | `record_submission`: submission + evidence + attempt transition in one transaction | attempt ID | Returns the existing submission |
| Concurrent submit | Conditional update `issued → grading` (optimistic concurrency) | attempt ID | Second request gets 409, or the replay result |
| Written work / audit | `record_submission` with no attempt | — (new work each time) | — |
| Viva completion | `finish_viva`: result + L3 evidence | viva ID (`result is null` check) | No-op |
| Viva start | Partial unique index `viva_one_open` | submission ID | Returns the open viva |
| Payment webhook | Event row unique `(provider, event_id)`; entitlement unique `(user, feature, source_ref)`; payment unique `(provider, payment_id)` | Razorpay event ID, or the body hash | Processed or ignored: acknowledged. Failed: reprocessed. |
| Passport revocation | One update with `revoked_at` (first revocation wins) plus an event | share ID | Returns the revoked share |
| Job enqueue | Unique `idempotency_key` | e.g. `grading.retry:<attempt>:<run>` | Returns the existing job |
| Erasure | `erase_user` in one transaction | user ID | A second call finds nothing |

## Durable workflows

- **Grading.**
  - The answer is persisted in `assessment_attempts.answer` **before** grading starts, so a crash never loses a submission.
  - A runner or worker fault produces `grading_failed`, plus a `grading.retry` job, plus HTTP 503 `grading_delayed`. No evidence and no failed result are written: it is never counted as a student failure.
  - The student can resubmit to retry immediately (the stored answer is graded). The cron backstop regrades.
  - A `grading` attempt untouched for 2 minutes is presumed crashed and is swept into a retry job.
- **Jobs.**
  - Lease with `FOR UPDATE SKIP LOCKED`; an expired lease is re-claimed (counts as an attempt).
  - Backoff is 30 s × 2^attempts, capped at 1 h. After `max_attempts` the job is **dead**: listed by `GET /api/jobs/drain?status=dead`, requeued manually (OPERATIONS.md).
  - The handler registry lives in `lib/jobs/handlers.ts`.
- **Scheduling.**
  - `vercel.json` cron runs daily (`15 3 * * *`), the most a Hobby plan allows. On Pro, raise it to every 5–15 minutes.
  - The drain stops claiming after a 45 s budget (`maxDuration` 60 s).
  - Market ingestion stays an offline script (Persona 02): Vercel's filesystem is read-only and runs are minutes long.
- **Why no Redis or queue service:** volumes are small, Postgres already gives atomic leasing, and job history sits next to the data it changes.

## Provider integration framework

- **One pattern, already in the codebase:** `lib/intel/providers/http.ts` (`ProviderHttp`). It provides:
  - timeouts;
  - classified errors: `unconfigured | auth | rate_limited | timeout | network | server | client | invalid_response`;
  - retries with backoff on retryable classes only;
  - a minimum interval between requests;
  - an optional cache that records the original fetch time;
  - credentials passed outside the logged and cached URL.
- **Adapters** normalise to internal types and are covered by fixtures: ESCO, NCO, O*NET, Adzuna.
- **Rules for new providers** (Judge0, GitHub, Hugging Face):
  - an adapter in `lib/intel/providers/` or `lib/providers/` on `ProviderHttp`;
  - Zod-validated responses;
  - never called from React components;
  - failures surface as a classified error, never as fabricated data.
  - Judge0 belongs behind the `SqlRunner`-style executor port, and its failures map to `grading_failed`.
- **Razorpay is inbound only** (webhooks). Verification and normalisation live in `lib/services/billing.ts`.
- **Outage guarantees** (tested):
  - ingestion keeps earlier pages and earlier runs;
  - a grading fault does not fail the attempt;
  - a billing processing fault leaves the event `failed` and reprocessable, with entitlements unchanged.

## Errors and observability

- **One JSON log line per API request:** `ts, level, op, request_id, actor, status, duration_ms`, plus `error_class` and `error`. The same fields are emitted for grading, jobs, webhooks and passport link views.
- **Redaction:** values under keys matching token, secret, password, authorization, cookie, api_key, app_key, signature, answer, text, sql or email are redacted. Strings are capped at 300 characters.
- **Error classes:** `validation 400 · unauthenticated 401 · forbidden 403 · not_found 404 · conflict 409 · rate_limited 429 · provider/infrastructure/config 503 · internal 500`.
  - Only `DomainError` messages reach users.
  - Anything else becomes "Something went wrong on our side", with `request_id`.
  - The raw message goes to the log only.
- **Request ID:** every response carries `x-request-id`. A caller-supplied ID is accepted only if it matches `[A-Za-z0-9-]{8,64}`.
