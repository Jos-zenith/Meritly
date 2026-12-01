# Backend audit and architecture reconciliation

Stages 1 and 2 of the backend work (30 Nov 2026). Deliverables 1 (verified backend audit) and 2 (schema inventory).

Labels:
- **V**: verified, by reading the code or running it.
- **U**: unverified, because it depends on Vercel or Supabase settings that could not be inspected. No Supabase credentials exist locally.

## Test baseline (before any change)

| Check | Result |
|---|---|
| `pnpm test` | 179 / 179 passed |
| `pnpm e2e` | 3 / 3 passed |
| `pnpm typecheck` | clean |
| `pnpm build` | passes |

These are the final Persona 02 runs on the same tree. No change happened in between. There were no pre-existing failures.

## Stack and configuration (V)

| Area | What exists |
|---|---|
| App | Next.js 15 App Router; Node runtime on every route handler; `next.config.ts` keeps sql.js external and traces `data/**` |
| Auth | Supabase SSR cookies and **anonymous sign-in in middleware**, then an email link upgrade (`/api/session/email`, `/auth/callback`). Local mode: an httpOnly UUID cookie (`pp_uid`) plus a recovery key. |
| Data access | `lib/db/repo.ts` interface, with two implementations (Supabase, local JSON file) |
| Validation | Zod v4 on every JSON route, through `handler()` in `lib/api.ts` |
| Storage buckets | none |
| Webhooks | none |
| Background jobs | none |
| Database triggers and functions | none |
| CI | none |
| Deployment config | no `vercel.json` |

## Subsystem inventory (before)

| Subsystem | Classification | Evidence |
|---|---|---|
| Profiles / onboarding | Working but incomplete | `/api/profile` upserts; any field was writable by the client through PostgREST (policy "own profile update"), including `is_demo` and `passport_public` |
| SQL grading (sql.js, hidden tests) | Working and verified | 15 grader tests |
| Assessment attempts | **Technically unsafe** | The client received `seed + HMAC(user, seed)`. Hidden seeds were a public function of the seed, signatures never expired, and replay was unlimited. `SEED_SECRET` fell back to a hard-coded string. |
| Submission → evidence | **Technically unsafe** (not atomic) | Two separate writes; a failure between them left graded work without evidence |
| Evidence ledger | **Technically unsafe** | Append-only by convention only. RLS **allowed clients to INSERT their own evidence** (blueprint D1), so a user could forge L3 "passed". |
| Grading outcomes | **Technically unsafe** | "own submissions update" let a client rewrite `grading` |
| Viva | Working but incomplete, unsafe | Turns writable by the client; result and L3 evidence written separately; a double click could open two vivas |
| Roadmap | Working | Client INSERT policy existed (unneeded) |
| Passport | Working but incomplete | Public via handle plus consent flag only; no revocable links, no audit; **public view showed raw SQL answers and written text** |
| Market intelligence | Working (files) | 0002 tables defined but unused; 0001 `jds` and `market_snapshots` are written by `build-graph`, never read |
| LLM cache and call log | Working | `llm_calls` client INSERT policy (unneeded) |
| Billing / entitlements | Missing | none |
| Background processing | Missing | none |
| Data export / erasure | Missing | none |
| Observability | Missing | `console.error` only; 500 responses returned raw `e.message` (database errors could leak) |
| Local store in production | **Technically unsafe** (U) | On Vercel without Supabase it writes `/tmp`, which is lost per instance. Production's configuration is unverified. |
| `tasks` table | Dead schema | never read or written |
| `jds` / `market_snapshots` vs `job_postings` / `market_snapshots_v2` | Duplicated | 0001 vs 0002; only the files are read |

## Critical flow traces

### Before

**Assessment completion.**
1. The task page computes `seed = random` and `sig = HMAC(user:seed)`, and sends both to the browser.
2. `POST /api/sql/submit {taskId, sql, seed, sig}` verifies `sig` and grades on `hiddenSeeds(seed)`.
3. `repo.insertSubmission()`, then a **separate** `repo.appendEvidence()`.
4. Redirect to `/results/<id>`.

Failure modes: replay with the same `seed`/`sig`; predictable hidden datasets; an orphan submission if the second write fails; a grader crash returning 500 with nothing saved, so the answer was lost.

**Viva.**
1. Start: `createViva`. A race could create two.
2. Each answer: `scoreVivaTurn`.
3. On the third answer: `appendEvidence(L3)`, then `updateViva(result)`. Two writes; turns were writable from the client.

**Passport.**
- `/passport/<handle>`: `adminRepo` reads after a `passport_public` check.
- No links, no revocation records, no audit.
- Raw answers were rendered for everyone.

**Payments.** Absent. Nothing could grant access; there was nothing to spoof yet.

### After

See ARCHITECTURE.md: attempt state machine, atomic `record_submission`, `finish_viva`, share tokens and the webhook pipeline.

## Schema inventory

| Migration | Objects | State |
|---|---|---|
| 0001_init | `profiles`, `jds`, `market_snapshots`, `tasks`, `submissions`, `evidence`, `viva_sessions`, `roadmaps`, `llm_cache`, `llm_calls`; RLS with own-row policies including client INSERT/UPDATE | Applied in Supabase mode (U). **Executed for the first time in tests in this stage, on PGlite (real Postgres)**; it applies cleanly. |
| 0002_market_intelligence (Persona 02) | `competencies`, `competency_aliases`, `external_concepts`, `concept_mappings`, `ingestion_runs`, `raw_postings`, `job_postings`, `posting_skills`, `market_snapshots_v2` (+ immutability trigger) | Not applied anywhere. Now executed in tests; applies cleanly. Raw tables relied on RLS-with-no-policy only; 0003 also revokes their grants. |
| 0003_backend_foundation (this stage) | see MIGRATIONS.md | Not applied anywhere; executed in tests |

## Reconciliation with Persona 01 (blueprint) and Persona 02

| Upstream decision | Repository reality | Resolution |
|---|---|---|
| ADR-003: server-only evidence writes; DB-enforced append-only | Client writes allowed | Implemented: 0003 drops client write policies and revokes grants; trigger on `evidence`; service-role writes bound to the session user |
| ADR-004: server-issued attempts, secret hidden seeds, single graded submission | Signed seeds, replayable | Implemented: `assessment_attempts`, HMAC-derived hidden seeds plus a commitment, idempotent `record_submission`. **Deviation:** the blueprint suggested hiding hidden-dataset expected rows from results. Attempts are now single-use and their seeds unpredictable, so those rows no longer help with any other attempt. They are kept as feedback. The answer keys in the public repo remain content work for the Assessment persona. |
| ADR-010: Postgres jobs + Vercel Cron | none | Implemented: `jobs`, `claim_jobs` (SKIP LOCKED), backoff, dead-letter, `/api/jobs/drain`, daily cron (Hobby plan limit) |
| ADR-012: entitlements before payments; Razorpay later | none | **Partial, by design.** Entitlements plus a verified, idempotent webhook pipeline exist. `PLANS` is empty and there is no checkout, so no money flow is enabled until pricing is decided. |
| Blueprint M0: renumbered migration | Persona 02 took 0002 | This stage's migration is `0003_backend_foundation.sql` and includes M0's server-writes fix |
| Blueprint: Repo → read repo + write repo | single RLS client | `SupabaseRepo(read RLS client, write service role, owner)` plus `ownerScoped()` |
| Persona 02: market data from committed files; 0002 tables unapplied | as described | Kept. Moving intel into Postgres is a later milestone; no duplicate tables added |
| Persona 01: "submissions" migrate into attempts | — | **Smaller safe choice:** `submissions` stays the graded record (preserves every existing row and API); `assessment_attempts` references it |
