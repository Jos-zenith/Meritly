# Operations: configuration, observability, runbooks, performance

Deliverables 11 (observability), 13 (performance review) and 15 (environment configuration).

## Environment configuration

All variables are listed in `.env.example`. **Server-only** means never prefixed `NEXT_PUBLIC_` and never read in client components.

| Variable | Required | Scope | Purpose / behaviour when missing |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **production** | public | Without them the app uses the local file store, which **refuses to start in production** |
| `SUPABASE_SERVICE_ROLE_KEY` | **production** | server-only | All writes go through it. Without it, sessions are read-only. |
| `SEED_SECRET` (≥ 32 chars) | **production** | server-only | Derives hidden datasets. Missing in production: submissions fail with 503 `seed_secret_missing`. Rotating it invalidates open (ungraded) attempts only (their commitment no longer matches, so grading fails safely as `grading_failed`). |
| `CRON_SECRET` (≥ 16 chars) | for jobs | server-only | `/api/jobs/drain` returns 503 without it. Set the same value in Vercel so Cron sends it. |
| `RAZORPAY_WEBHOOK_SECRET` | for billing | server-only | Webhook returns 503 without it. Billing stays inert while `PLANS` is empty. |
| `VERCEL_ENV` / `MERITLY_ENV=production` | — | — | Turns on the production guards |
| `MERITLY_ALLOW_EPHEMERAL_STORE=1` | no | — | Deliberately allow the local store in production (a throwaway demo; data is lost) |
| `MERITLY_LOG=off` | no | — | Silence logs (tests) |
| `ANTHROPIC_API_KEY`, `LLM_*` | optional | server-only | AI features show "unavailable" without them |
| `ONET_API_KEY`, `ADZUNA_*` | optional | offline scripts | See `docs/intel/SOURCES.md` |

## Observability

- **Every API request** logs one JSON line: `op`, `request_id`, `actor` (pseudonymous user UUID), `status`, `duration_ms`, and `error_class`/`error` on failure.
- **Workflow events** use the same shape:

  | Event | Workflow |
  |---|---|
  | `attempt.graded`, `attempt.grading_failed` | Grading |
  | `job.<kind>` (status, retry, duration), `jobs.drain` | Background jobs |
  | `billing.webhook` (processed, ignored, failed, rejected) | Payments |
  | `passport.link.view` (ok, revoked, expired, private, not_found) | Passport links |
  | `me.erase` (counts only) | Erasure |

- **Durable state** that can be queried instead of read row by row:

  | State | Query |
  |---|---|
  | Stuck grading | `assessment_attempts where status in ('grading','grading_failed')` |
  | Failed jobs | `jobs where status in ('failed','dead')` |
  | Webhook problems | `payment_events where status in ('failed','ignored')` |
  | Passport audit | `passport_events` |

- **Tracing a user report:** the `x-request-id` header in the response matches the `request_id` in the logs.

## Runbooks

**"My results never appeared" (grading delayed)**
1. `select id, status, grading_runs, last_error, updated_at from assessment_attempts where user_id = '<uid>' order by issued_at desc limit 5;`
2. If it is `grading_failed`: the student can resubmit (this retries the stored answer immediately), or the next cron drain retries it.
3. To force a retry: `curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/jobs/drain`.
4. If `last_error` mentions a commitment mismatch: `SEED_SECRET` changed after the attempt was issued. That attempt cannot be graded; the student starts a new attempt.

**Dead jobs**
1. List them: `GET /api/jobs/drain?status=dead` (with the bearer secret). Fix the cause.
2. Requeue: `update jobs set status='queued', attempts=0, run_after=now(), last_error=null where id = <id>;`

**Webhook "ignored" or "failed"**
1. Run `select event_type, status, error, received_at from payment_events order by id desc limit 20;`
2. If `failed`: Razorpay retries automatically, and redelivery reprocesses the event.
3. If `ignored` with "unknown plan": add the plan to `PLANS` and replay the delivery from the Razorpay dashboard. It is the same event id, and because its status is `ignored` it would be skipped, so first set `status='received'` for that row.

**Revoking every link for a user (incident)**
```sql
update passport_shares set revoked_at = now(), revoke_reason = 'incident' where user_id = '<uid>' and revoked_at is null;
```
Optionally also set `profiles.passport_public = false`.

**Erasure request received by email (user cannot sign in)**
1. Verify identity out of band.
2. Run `select erase_user('<uid>');`
3. Delete the auth user in the Supabase dashboard.

## Performance review

Measured locally on 30 Nov 2026 (Windows laptop, Node 22).

| Path | Measurement | Assessment |
|---|---|---|
| Grade T1 (5 tests × 3 hidden datasets) | p50 181 ms, max 203 ms (5 runs) | Fine inside the 60 s function limit; one worker spawn per grading |
| Grade T2 (8 tests × 3) | p50 205 ms, max 233 ms | Fine |
| Market data cold load | postings.jsonl 289 rows: 25 ms; 24 snapshots: 19 ms | Cached in memory per instance |
| Local store read | 415 KB `db.json`: 3.7 ms per read | Development only; whole-file reads are O(data) |

Query patterns and indexes:
- **Per-request reads are all per-user and indexed:**
  - evidence: `(user_id, competency)`;
  - submissions: `(user_id, created_at desc)`;
  - attempts: `(user_id, issued_at desc)`;
  - vivas: `(user_id, created_at)` and `(submission_id)`;
  - shares: `(user_id, created_at)`;
  - entitlements: partial on active.
- **Workers:** the job claim uses the partial `jobs_ready` index plus SKIP LOCKED. The retry sweep uses `attempts_retry` (partial).
- **N+1:** none found. Readiness is computed in memory from one ledger read.

Expected bottlenecks, with when to act:
1. **The passport lists all of a user's submissions with full `grading` JSON.** Project the columns, or add a summary column, when users exceed about 100 submissions.
2. **`listEvidence` has no limit.** Add a per-competency "latest" view, or a cached projection, if ledgers exceed about 5,000 rows.
3. **Supabase connections.** PostgREST pools connections, so no app-side pool is needed. Direct Postgres access from serverless functions would need the Supavisor transaction pooler.
4. **Rate limits are per instance.** Move them to Postgres (a rate table with upsert) or an edge KV if abuse appears.
5. **The daily cron is too slow a backstop.** On the Pro plan, run the drain every 5–15 minutes. Students can already retry their own failed grading instantly.
