# Production-readiness report

Deliverable 17, with the per-deliverable summary requested for all 17.

## Verdict

**Not production-ready yet, but the blocking defects are fixed in code.**

What is verified:
- The database security model is tested on real Postgres: RLS, grants, triggers, atomic RPCs, leasing and erasure.
- The application flows are tested end to end on the local store.

What remains before production:
1. Apply the migrations to a Supabase project.
2. Run the Supabase code path against it. PostgREST calls and RPCs have **never** run against a live Supabase project; no credentials were available.
3. Set the production secrets.
4. Move the assessment answer keys out of the public repository.
5. Complete the legal review in SECURITY.md.

## Test results

| Suite | Before | After | Failed |
|---|---|---|---|
| Vitest (unit, pipeline, grader, intel) | 179 | 179 | 0 |
| Database security and integrity (`tests/db`, PGlite) | — | 26 | 0 |
| Backend services (`tests/backend`) | — | 25 | 0 |
| **Vitest total** | **179** | **230** | **0** |
| Playwright e2e (`happy-path` 3 + `backend` 4) | 3 | 7 | 0 |
| `pnpm typecheck`, `pnpm build` | pass | pass | — |
| Documented 0003 rollback executed on PGlite | — | rows intact, policies restored | — |
| `pnpm seed` (full demo journey through the new atomic paths) | pass | pass | — |

## Deliverables

| # | Deliverable | What changed and why | Files | Migration | Security implication | Tests | Known limitations |
|---|---|---|---|---|---|---|---|
| 1 | Backend audit | Inventory, flow traces, classification, baseline | `docs/backend/AUDIT.md` | — | Found client evidence forgery, client grading edits, replayable attempts, error leakage, raw answers on public passports | Baseline 179 + 3 | Production Supabase state unverified |
| 2 | Schema inventory | 0001 and 0002 executed for the first time (they apply cleanly) | AUDIT.md | — | 0002 raw tables relied only on RLS-without-policy | `tests/db` | — |
| 3 | Domain model | Attempts, shares and events, payments vs entitlements, jobs, erasure log; explicit status models; `submissions` kept as the graded record (no duplicate concept) | `lib/db/types.ts`, ARCHITECTURE.md | 0003 | Ownership on every table | `tests/db`, `tests/backend` | Market tables (0002) still unused; intel reads files |
| 4 | Migrations | `0003_backend_foundation.sql`, additive; NOT VALID constraints; guarded index | `supabase/migrations/0003_backend_foundation.sql` | 0003 | Removes client writes | Migration-on-legacy-data test; rollback executed | Not applied to any environment |
| 5 | RLS | Owner-read only; all client writes dropped and revoked; server-only tables have no grants | 0003 | 0003 | Closes D1 | 15 attack tests incl. baseline exploit | PostgREST layer not exercised |
| 6 | Service architecture | Read/write split; owner binding; `ownerScoped`; attempts, passport, billing and jobs services; atomic writes in actions | `lib/db/*`, `lib/services/{attempts,passport,billing}.ts`, `lib/services/actions.ts` | — | IDOR protection in local mode too | 25 service tests | — |
| 7 | API contracts | Envelope with codes and request id; new endpoints; submit contract changed to `{attemptId, sql}` | `lib/api.ts`, `app/api/**`, `docs/backend/API.md` | — | No client-supplied ids; safe errors | e2e backend spec | Viva question route streams (outside the wrapper; has ownership checks) |
| 8 | Provider framework | Documented the existing `ProviderHttp` as the single pattern; Razorpay inbound verification | ARCHITECTURE.md, `lib/services/billing.ts` | — | Credentials never logged (tested in Persona 02) | provider + billing tests | Judge0 and GitHub not implemented (later milestones) |
| 9 | Durable workflows | Postgres job queue, lease, backoff, dead-letter, sweep, drain route, daily cron; grading retry | `lib/jobs/*`, `app/api/jobs/drain`, `vercel.json` | 0003 | Bearer-protected drain | jobs SQL test + runner tests | Daily cron on Hobby; raise on Pro |
| 10 | Idempotent operations | Attempt submit, viva finish, webhook, enqueue, revoke, erase | see ARCHITECTURE.md table | 0003 | Replay-safe | replay, concurrency and redelivery tests | — |
| 11 | Errors and observability | Structured logs with redaction, error classes, request ids; raw errors no longer returned | `lib/obs/*`, `lib/api.ts`, viva answer route | — | No secret or answer logging | redaction test | No log drain or alerting configured |
| 12 | Security report | Threat review, elevated-path audit | `docs/backend/SECURITY.md` | — | — | — | Security headers, shared rate limiter, captcha: open |
| 13 | Performance review | Measured grading and data load; indexes | `docs/backend/OPERATIONS.md` | 0003 indexes | — | measurements | Not load-tested |
| 14 | Automated tests | PGlite Supabase harness; DB, service and e2e suites | `tests/db/*`, `tests/backend/*`, `e2e/backend.spec.ts`, `vitest.config.ts` | — | — | 230 + 7 | — |
| 15 | Environment docs | All variables, with failure behaviour | `.env.example`, OPERATIONS.md | — | — | — | — |
| 16 | Migration and recovery docs | Deploy order, checks, validation, rollback | `docs/backend/MIGRATIONS.md` | — | Rollback re-opens D1 (documented) | rollback executed | — |
| 17 | Readiness report | This file | — | — | — | — | — |

### Other changes made along the way

| Change | Why |
|---|---|
| `lib/db/local.ts` retries `rename` on EPERM/EBUSY/EACCES | A real Windows failure seen while seeding |
| The local store refuses production, unless `MERITLY_ALLOW_EPHEMERAL_STORE=1` | Blueprint D4 |
| The local session cookie can no longer adopt the demo user's id | Previously this gave write access to the demo |
| Public passports no longer show raw submissions | Privacy |
| `seedSecret()` requires ≥ 32 characters in production | Hidden datasets must not be predictable |

## Go-live checklist

1. Create the Supabase project (region near users). Enable anonymous sign-ins and email links.
2. Set the Vercel environment: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SEED_SECRET` (`openssl rand -hex 32`), `CRON_SECRET`.
3. Deploy this code, **then** apply migrations 0001–0003 in order. Run the post-migration checks (MIGRATIONS.md).
4. Smoke test against Supabase:
   - onboarding;
   - T1 submit, then a replay of the same attempt;
   - the viva;
   - a share link, then revocation;
   - an export;
   - erasure of a test account;
   - `select` as `authenticated` through PostgREST, trying to insert into `evidence` (expect 401 or 403).
5. Run `pnpm seed` against Supabase for the demo persona.
6. Before showing results to employers, move `lib/tasks/quickkart/reference.ts` and `lib/tasks/audit.ts` (answer keys) out of the public repository and rotate the task content.
7. Add security headers and CI (typecheck, test, build, e2e) before opening sign-ups widely.
8. Complete the legal questions in SECURITY.md, then publish a privacy notice.
9. Billing: decide pricing, add `PLANS`, configure the Razorpay webhook and `RAZORPAY_WEBHOOK_SECRET`. Verify one real test-mode payment and one refund end to end.
