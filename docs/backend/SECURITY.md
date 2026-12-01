# Security validation report

Deliverables 5 (RLS policies) and 12 (security validation), plus data governance.

**What the database claims rest on:** tests that run the real migration files on PGlite, a real PostgreSQL. The test database reproduces Supabase's roles, `auth.uid()` and Supabase's default grants of everything to `anon` and `authenticated`, so only policies and revokes stand between a client and the data. PostgREST and GoTrue themselves were **not** exercised (no Supabase project was available).

## RLS and grants after 0003

| Table | `anon` | `authenticated` (a student) | Writes |
|---|---|---|---|
| profiles | none | own row (select) | service role only |
| submissions | none | own rows (select) | service role only; answer and grading immutable after grading (trigger) |
| evidence | none | own rows (select) | service role only; **UPDATE/DELETE blocked for every role** (trigger), except inside `erase_user` |
| assessment_attempts | none | own rows (select) | service role only |
| viva_sessions | none | own rows (select) | service role only |
| roadmaps | none | own rows (select) | service role only |
| passport_shares | none | own rows (select; hash readable by its owner only) | service role only |
| passport_events, payment_events, jobs, erasure_log | none | **none** (no grant) | service role only |
| payments, entitlements | none | own rows (select) | service role only |
| llm_calls | none | own rows | service role only |
| llm_cache | none | none | service role only |
| jds, market_snapshots, tasks, competencies, aliases, concepts, mappings, market_snapshots_v2 | select | select | service role only |
| raw_postings, job_postings, posting_skills, ingestion_runs | **none** (grants revoked) | **none** | service role only |
| functions `record_submission`, `finish_viva`, `claim_jobs`, `complete_job`, `fail_job`, `erase_user` | no execute | no execute | service role |

### Tested attacks (`tests/db/rls.test.ts`)

All were run as the role a real caller would hold:
- **Baseline proof:** with 0001 alone, a student inserts L3 "passed" evidence and rewrites their grading. Both succeed (defect D1 reproduced).
- **After 0003, each of these fails:**
  - forging evidence;
  - rewriting grading;
  - inserting submissions, roadmaps or profile changes;
  - changing `user_id` to take over rows;
  - moving one's own attempt to `graded`;
  - granting oneself an entitlement;
  - inserting payments or payment events;
  - reading payment events, jobs or the erasure log;
  - calling `record_submission`, `erase_user` or `claim_jobs`.
- A student sees only their own profile, submissions, evidence, attempts, shares and entitlements. Anonymous callers see no user data and cannot read raw postings.
- Even the service role cannot update or delete evidence, or change graded answers.

## Elevated access: every service-role path

| Call site | Why elevated | Guard before elevation |
|---|---|---|
| `lib/db/supabase.ts` write client (via `repoFor`) | 0003 removed client writes | Bound to the session user: inserts must carry that id, updates filter on it (`bind`, `scope`), then `ownerScoped()` |
| `components/passport-view.tsx`, `app/passport/[handle]` | Show another user's passport | Owner, or `passport_public = true`. Non-owners get results only; raw answers are hidden. |
| `app/p/[token]` → `resolveShare` | Token lookup | Token format check, hash lookup, not revoked, not expired, owner consent on; 30/min per IP; every outcome logged |
| `app/api/billing/razorpay/webhook` | No user session | HMAC signature verified before any database access; 256 KB cap |
| `app/api/jobs/drain`, `lib/jobs/handlers.ts` | Worker | Constant-time `CRON_SECRET` bearer check; handlers are idempotent |
| `app/api/sql/submit` → `opsStore()` | Enqueue a retry job | Only after the scoped repo verified attempt ownership |
| `app/api/me/erase` → `auth.admin.deleteUser` | Delete one's own auth user | Session user only; confirmation phrase; not for the demo or read-only sessions |
| `app/api/session/demo`, `app/api/session/restore` | Look up the demo profile / local recovery | Demo is read-only. Restore works in local mode only (refused when Supabase is configured; the local store refuses production). |
| `lib/services/llm-stats.ts` | Aggregate LLM statistics on `/how-it-works` | Returns aggregates only, with no session ids |
| `scripts/demo/seed-demo.ts` | Offline seeding | CLI only |

`SUPABASE_SERVICE_ROLE_KEY` is read only in `lib/db/supabase-admin.ts`. Nothing imports it from a client component; client components only call `fetch`.

## Threat review

| Threat | Status |
|---|---|
| Broken access control / IDOR | Fixed: no client writes (RLS + revokes); `ownerScoped()` on every request repo (tested: user B cannot read or modify A's submission, attempt, share or export). By-id pages still also check ownership. |
| Client-supplied ownership fields | No route accepts a user id; the service-role write path refuses an owner mismatch |
| Grading manipulation / replay | Attempts are single-use, server-issued and expire after 24 h; hidden seeds come from HMAC(`SEED_SECRET`, attempt id) and are never sent; a commitment is stored; graded fields are immutable. **Remaining:** reference solutions and the audit key are in the public repository (assessment content work). |
| Hidden test access | Test definitions and oracles are code, never stored in tables students can read; hidden seeds are not derivable without the secret |
| SQL injection | All database access goes through PostgREST query builders or parameterised SQL. Student SQL runs only in sql.js in a worker, with a single-statement read-only guard, a fresh in-memory database and a 2 s kill. |
| XSS | React escaping; `dangerouslySetInnerHTML` is not used anywhere in `app/`, `components/` or `lib/` (grep, 30 Nov 2026) |
| CSRF | JSON POST bodies; SameSite=Lax cookies; no state change on GET (the cron drain is bearer-authenticated) |
| SSRF | No user-supplied URLs are fetched; provider base URLs are constants |
| Secret exposure | Secrets are server-only env vars; logs redact credential-like keys; provider credentials are never logged (tested) |
| Unsafe redirects | `/auth/callback` redirects to a fixed path on the same origin |
| File uploads | None exist |
| Webhook forgery and replay | HMAC verification (constant time) before parsing; event deduplication; amount, currency and plan validation; unknown user or plan grants nothing (tested) |
| Excessive usage | Per-instance limits on submit, share, export, erase and public links; the LLM per-session hourly limit is durable. **Remaining:** no shared rate limiter and no captcha on anonymous sign-in. |
| Privilege escalation via profile flags | `is_demo` and `passport_public` are now server-set only |
| Information leakage | Internal errors return a generic message plus a request id; public passports omit raw submissions |
| Security headers | **Not added in this stage.** Recommended: CSP, X-Frame-Options and Referrer-Policy through `next.config.ts` headers, after checking the Monaco editor and the sql.js worker (needs `worker-src blob:`). |
| Dependencies | `@anthropic-ai/sdk` is pinned to `latest` (blueprint item; not changed here). No `pnpm audit` in CI yet. |

## Data governance (DPDP Act 2023 and the DPDP Rules 2025): design, not a compliance claim

| Data category | Purpose | Where | Retention today |
|---|---|---|---|
| Account identity (auth user, optional email) | Sign-in, saving progress | Supabase Auth | Until erasure |
| Profile (education, year, interests, claimed skills, hours, target role, handle, display name) | Personalised gaps and roadmap | `profiles` | Until erasure |
| Submissions (SQL, written text, viva answers) | Grading, evidence, viva | `submissions`, `viva_sessions`, `assessment_attempts.answer` | **Indefinite: needs a decision** |
| Evidence and roadmaps | Readiness, passport | `evidence`, `roadmaps` | Until erasure |
| Share links and views | Controlled disclosure | `passport_shares`, `passport_events` | Until erasure |
| Payments | Accounting | `payments`, `payment_events` | Kept after erasure, unlinked (`user_id` NULL) |
| LLM call log | Cost and rate limiting | `llm_calls` | Until erasure (no time limit yet) |
| Request logs | Operations | Vercel logs | Vercel's retention; ids only, no answers |

**Implemented:**
- data export (`GET /api/me/export`);
- erasure (`POST /api/me/erase`: `erase_user` plus deletion of the auth user, with only a hash logged);
- passport consent and per-link revocation with an audit trail;
- minimised logs;
- public views without raw submissions.

**Open questions for legal review:**
1. The notice and consent text, and its records. There is no consent-version table yet.
2. Retention periods for submissions, LLM logs and payment events (accounting law).
3. Whether anonymous sessions need notice before data is stored.
4. Children's data: whether any users under 18 are possible (verifiable parental consent).
5. Processor agreements and data location: Supabase region, Vercel, Anthropic (LLM prompts contain student answers).
6. Correction workflow beyond profile editing.
7. Breach notification procedure and grievance officer contact.
8. Whether evidence derived from a deleted account may be kept in anonymised aggregates. It is not kept today.
