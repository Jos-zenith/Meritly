# Defect register (Persona 08, deliverable G)

State on 1 Dec 2026. Every entry was reproduced on a local production build (`pnpm build && pnpm start`) with controlled test students, unless marked otherwise. Nothing here was tested against production. Nothing is committed.

**Severity:** P0 blocks any release (data exposure, forged credentials, loss of records). P1 must be fixed before real students rely on it. P2 must be fixed or explicitly accepted before production. P3 should be fixed; acceptable for a limited pilot. P4 minor.
**Owner** is the persona or person whose area the fix belongs to. Persona 08 fixed only security and reliability controls and did not change business rules (assessment content, evidence rules, readiness, design).

## Summary

| ID | Sev | Title | Status | Owner | Regression test |
|---|---|---|---|---|---|
| QA-022 | **P1** | Correct SQL answers graded as failures under load (false time-outs) | **Fixed** | P08 (grader runtime) | `tests/qa/sql-resources.test.ts` (QA-022 cases), `pnpm qa:grader-burst` |
| QA-023 | P2 | One observed 28-minute stall of grading requests under load | Mitigated, not reproduced; monitoring | P08 → P03 | Bounded start-up and termination; `grader.*` warnings in logs |
| QA-001 | P1 | Paid AI endpoints callable without limit by dropping cookies | **Fixed** (residual: per-instance limiter) | P08 → P03 for shared limiter | `e2e/security.spec.ts` › paid AI endpoints… |
| QA-002 | P3 | Session cookies never `Secure` | **Fixed** | P08 | Verify on an HTTPS deployment (local runs over HTTP) |
| QA-003 | P2 | No request-body size limit | **Fixed** | P08 | `e2e/security.spec.ts` › oversized request bodies… |
| QA-004 | P2 | No security headers (clickjacking, MIME sniffing, `x-powered-by`) | **Fixed** (residual: no script CSP) | P08 → P07 for script CSP | `e2e/security.spec.ts` › security response headers… |
| QA-005 | P2 | A guard-passing SQL query can grow the grader by ~1 GB | **Fixed** | P08 | `tests/qa/sql-resources.test.ts` |
| QA-006 | P2 | AI call worst case ~240 s, beyond every route's 60 s limit | **Fixed** | P08 | `tests/qa/ai-failures.test.ts` › router deadline |
| QA-007 | P1 | Reference solution and hidden-test definitions are in the public repository | Open | P04 + owner | — (repository change) |
| QA-008 | P1* | Local-mode identity is a permanent bearer id in an unsigned cookie | Open (accepted for local only) | P03 | `e2e/security.spec.ts` › public surfaces never expose… |
| QA-009 | P1* | Local store saturates at ~2.5 req/s; 40 concurrent students → 9 % resets | Open | P03 | `pnpm qa:load` (manual, local) |
| QA-010 | P2 | Supabase path (auth, RLS, RPCs) never run against a real project | Open (environment) | P03 + owner | `tests/db/*` on PGlite only |
| QA-011 | P2 | No live AI call has ever been made; holdout never run | Open (environment) | P05 + owner | `pnpm ai:eval --live` once a key exists |
| QA-012 | P2 | Code execution (Judge0) not configured; code assessments never run on real execution | Open (environment) | P04 + owner | `pnpm assess:probe`, `assess:calibrate` |
| QA-013 | P2 | Production deployment serves the first commit only | Open | owner | — |
| QA-014 | P3 | 13 high-severity advisories in production dependencies; SDK pinned to `latest` | Open | P03 | CI audit step (gates on critical) |
| QA-015 | P3 | Six error messages not announced to screen readers | **Fixed** | P08 | Code review (no component test runner) |
| QA-016 | P3 | Primary button text contrast 3.6:1 (WCAG 1.4.3 needs 4.5:1) | Open (design decision) | owner / P07 | `tests/ux/design-freeze.test.ts` freezes the current value |
| QA-017 | P3 | Email sign-in returns raw provider errors; had no rate limit | Partly fixed (rate limit) | P03 | — |
| QA-018 | P3 | Rate limits are in-memory per instance and trust `x-forwarded-for` | Open | P03 | — |
| QA-019 | P3 | No linter; no CI existed | Partly fixed (CI added) | P08 / owner | `.github/workflows/ci.yml` |
| QA-020 | P3 | Non-production deployments (e.g. Vercel preview) use the public development seed secret | Open | P03 | — |
| QA-021 | P4 | The SQL guard blocks the word `REPLACE`, so the `replace()` string function cannot be used | Open (business rule) | P04 | — |

\* Severity depends on deployment: P1 if any public deployment runs the local store (`MERITLY_ALLOW_EPHEMERAL_STORE=1`); P3 otherwise. The current live deployment's storage backend is unverified (QA-013).

## Details

### QA-022 · P1 · Correct answers graded as failures under load · Fixed
- **Found by:** journey B in the full e2e run. The published reference solution scored 4 of 5.
- **Evidence:** in the local store, **42 of 157 submissions of the exact reference solution were graded below full marks**, every one with "Query exceeded the 2-second time limit", nearly always on `t1_full` (the largest hidden dataset). All 42 happened during the load test and a parallel e2e run; the 115 from the previous two days have none. Each wrong grade also wrote failure evidence, which lowers the gap map and readiness. The brief's rule "infrastructure failures must not be recorded as student failures" was broken.
- **Cause:** the time limit is wall-clock. Under CPU saturation (one worker per concurrent submission, no cap, alongside the server and other processes), a correct query that normally takes milliseconds exceeded 2 s of real time. Worker start-up stretched to 2–6 s (30× normal) in the next load run, consistent with this.
- **Fix (runtime only; no grading rule changed), `lib/grader/runner-node.ts`:**
  1. A time-out counts against the student only if it **reproduces in a fresh worker**: a runaway query always does, a starved correct query does not.
  2. If the time-limit timer fired late (main thread blocked by more than 200 ms), the run is an infrastructure fault (`GraderOverloaded` → `grading_delayed`: answer kept, retried), never the student's time-out.
  3. At most cores − 1 grading workers run at once; others queue, and the time limit starts only when a job runs.
  4. A reply already queued when the timer fires is graded on its result.
- **Verification:** a 40-student load on the fixed build gave 0 of 8 reference submissions mis-graded (before: 42 of 157 under the same kind of load). `pnpm qa:grader-burst 40 starve` gave 40/40 full marks. Regression tests: a late timer with no reply → infrastructure fault (fails on the old code); a runaway query is still a time-out, after confirmation (≥ 2 limits); a memory breach is not re-run.
- **Data repair needed (owner decision, Persona 04/06):** the 42 wrong gradings in the local store belong to load-test accounts. Production has never graded under load. No rewrite was done. If any real student was graded during a busy period on an earlier build, re-grade from `assessment_results.raw_outcomes` or offer a retake.
- **Limitation:** the synthetic stress (`qa:grader-burst`) did not reproduce the failure on the *old* code either: machine-wide saturation is hard to recreate on demand. The fix is justified by the stored evidence, the mechanism and the regression tests, not by an A/B reproduction.

### QA-023 · P2 · One grading stall under load · Mitigated, monitoring
- In the first 40-student run after adding the worker cap, 8 submissions finished in about 14 s and **14 waited about 28 minutes**, then completed with correct grades; other pages were served meanwhile. Cause not established. Two unbounded waits existed in the runner and predate the cap: worker start-up (no time limit, no `exit` handler) and `worker.terminate()`. With the cap, one stuck run also holds a slot.
- **Mitigation:** start-up is bounded at 15 s (then `GraderOverloaded` → retried), early worker exit is handled, termination is bounded at 2 s, and slow queueing and start-ups are logged (`grader.queued`, `grader.slow_start`).
- **Since then:** one 40-student server run (8 reached grading: max 22 s) and two 40-way grader bursts. No stall. **Not proven fixed.** Watch the `grader.*` warnings in staging load tests.

### QA-001 · P1 · Paid AI endpoints callable without limit · Fixed
- **Where:** `lib/api.ts` (handler rate limit), `lib/llm/client.ts` (`rateCheck`), `app/api/ai/check/route.ts`, `middleware.ts`.
- **Cause:** limits were keyed only by user id. In local mode, middleware mints a fresh user id for every request without cookies, so each request had a fresh allowance. `/api/ai/check` had no route limit, and `rateCheck` skips the per-session hourly cap when there is no session. `/api/ai/check` and `/api/ai/jd` (no profile required) therefore allowed unlimited paid model calls once an API key is configured.
- **Reproduce (before):** 14 cookieless `POST /api/ai/check` from one address → 14 × 200.
- **Fix:** every rate-limited route is now also limited per client address, at 5× the per-user limit (shared campus networks). `/api/ai/check` limit 2/min per user. Restore and email-sign-in routes got address limits.
- **After:** the same 14 requests → 200, 200, …, then 429 from the 11th.
- **Residual:** the limiter is in-memory per server instance, so on serverless each instance has its own counters (QA-018). **Also set a monthly spend limit in the Anthropic console** before adding a key.

### QA-002 · P3 · Session cookies never `Secure` · Fixed
`pp_uid`, the demo cookie and the restore cookie had no `Secure` attribute. They now carry `Secure` whenever the request arrived over HTTPS (`middleware.ts`, `app/api/session/{restore,demo}/route.ts`); local HTTP testing is unaffected. The e2e test asserts `HttpOnly` and `SameSite=Lax`. `Secure` must be checked once on an HTTPS deployment.

### QA-003 · P2 · No request-body size limit · Fixed
- **Cause:** every route called `req.json()`, buffering any body before validation. zod 3.25.76 also has a high-severity advisory (memory exhaustion on oversized constrained collections).
- **Fix:** `readJson()` in `lib/api.ts` streams the body and stops at 512 KB, which is 4× the largest legitimate payload (a 64 KB code submission, JSON-escaped). A declared `Content-Length` above the limit is refused before reading. 413 `too_large`. Used by the handler and by the three routes that read bodies directly.
- **Reproduce:** POST an 8 MB body to `/api/sql/submit`. Before: fully buffered, then 400. After: 413 without buffering.

### QA-004 · P2 · No security headers · Fixed (partial)
- **Before:** no CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, HSTS or `Permissions-Policy`; `X-Powered-By: Next.js` was sent. Every page, including the assessment workspace and Passport, could be framed by another site.
- **Fix (`next.config.ts`):** `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`, `X-Frame-Options: DENY`, `nosniff`, `strict-origin-when-cross-origin`, HSTS 1 year, `Permissions-Policy` denying camera, microphone, geolocation, payment and USB; `poweredByHeader: false`.
- **Residual:** no `script-src`. Next's inline bootstrap needs nonces (middleware) and the browser SQL runner needs `wasm-unsafe-eval`; that change needs its own testing. Owner: P07/P03.

### QA-005 · P2 · SQL grader memory exhaustion · Fixed
- **Cause:** sql.js is WebAssembly. Queries that pass the read-only guard can build huge values within the 2 s time limit. Node's `resourceLimits` does not cover wasm memory.
- **Measured before** (`pnpm qa:sql-probe`, real guard and runner): `printf('%500000000d', 1)` → +1,020 MB resident in 2.2 s; `hex(zeroblob(2e8))` → +620 MB. A handful of concurrent submissions would exhaust a serverless instance (1–3 GB).
- **Fix:** memory watchdog in `lib/grader/runner-node.ts`. It reads the worker's own heap statistics, including wasm memory, every 25 ms, and works while the worker is blocked in SQL. Above 256 MB it terminates the worker exactly as a timeout does: the case fails with "Query exceeded the 256 MB memory limit". Per worker, so other students' concurrent jobs are unaffected. No grading rule changed (`timedOut` was already treated as a failed case).
- **After:** the same queries stop at +33 MB / 361 ms and +228 MB / 592 ms. The server event loop stayed responsive throughout (lag ≤ 20 ms, before and after).

### QA-006 · P2 · AI call could outlive the route · Fixed
- **Cause:** SDK timeout 30 s × SDK retry × corrective retry × fallback tier gave a worst case of about 240 s per call. Every AI route has `maxDuration = 60`, so the platform would kill the request mid-call and the student would see a hung viva instead of "AI unavailable".
- **Fix:** one 40 s budget per `callStructured` (`CALL_DEADLINE_MS`), shared by retries and fallback; the per-attempt SDK timeout shrinks to what is left. Logged with `error_class: "timeout"`. The viva's two judge runs are parallel, so a turn stays under 60 s.
- **Test:** a provider that never answers is cut off at the deadline as `provider_error`.

### QA-007 · P1 · Answer keys in the public repository · Open
- `lib/tasks/quickkart/reference.ts` (T1/T2 reference SQL), `hidden-tests.ts` and `oracle.ts` were pushed to the public GitHub repository in the first commit. Hidden *datasets* stay secret (HMAC seeds), but a student can submit the published reference query and receive 5/5 and an L1 Passport claim.
- `lib/assessment/private/` (backend and ML suites, calibration solutions) is untracked. **Committing it as-is would publish those suites too.**
- **Fix (owner + P04):** move reference solutions and hidden suites to a private package or repository, injected at build or deploy time; rotate T1/T2 to new dataset versions afterwards (the published references remain valid for the current versions). Persona 08 did not move them, because it changes repository structure and assessment versions.

### QA-008 · P1* · Local-mode identity is a permanent bearer id · Open
- In local mode the account *is* the `pp_uid` cookie value, which is the profile UUID. It is also the "recovery key" shown on the profile page and accepted by `POST /api/session/restore`. Sign-out deletes the browser's cookie but cannot invalidate the id. Anyone who obtains it has permanent full access (submit, export, erase), and there is no rotation.
- **Verified safe:** the id is not exposed on public surfaces (public Passport HTML, share-link page, verify API: e2e test), and guessing a 122-bit random id is infeasible (restore is now rate-limited too).
- **Mitigation in place:** the local store refuses to start in production unless `MERITLY_ALLOW_EPHEMERAL_STORE=1`.
- **Requirement:** production must use the Supabase path (real sessions, invalidation, email recovery). Never enable the escape flag on a public deployment.

### QA-009 · P1* · Local store throughput · Open
- **Measured** (`pnpm qa:load`, local production build, one Windows laptop): 10 concurrent students → 2.6 req/s, 0 errors, Home p50 5.9 s; 40 concurrent → 2.1–2.4 req/s, **7.8–9.1 % `ECONNRESET`**, roadmap p50 23–31 s, server peak 972 MB.
- **Cause** (`pnpm qa:perf`): every repository call synchronously reads and parses the whole 6 MB `.data/db.json` (108 ms), and every write re-serialises it. Evidence evaluation alone takes **4 ms** median (12.5 ms max) once the data is in memory, so the engine is not the bottleneck.
- The resets most likely come from the saturated server (keep-alive sockets timing out while responses take 20 s or more); the exact mechanism is unconfirmed.
- **Impact:** any demo or pilot on the local store. The Supabase path is unmeasured (QA-010).

### QA-010 to QA-013 · environment gaps
- **QA-010:** RLS, grants, RPCs and the erase function are tested by running the real migrations on PGlite under Supabase-like roles (`tests/db/`). That is strong evidence but not proof: no test has touched a real Supabase project, its auth or its storage. **Run the `tests/db` scenarios and `e2e/security.spec.ts` against a staging project (`QA_STAGING=1`) before production.**
- **QA-011:** all AI behaviour is verified with test doubles and the offline evaluation. Model quality, latency and cost are unmeasured.
- **QA-012:** code assessments show "execution not configured". Public Judge0 was probed with trivial programs only, by design.
- **QA-013:** `meritly-two.vercel.app` runs the first commit. It predates every fix in Personas 02–08, including the assessment-integrity, evidence and security fixes, and shows superseded data (for example 113 role postings; see VALIDATION.md §6).

### QA-014 · P3 · Dependencies
`pnpm audit --prod`: 1 low, 15 moderate, 13 high, 0 critical.
- **axios (high ×4):** only via `linkedin-jobs-api`, used only by the disabled LinkedIn scrapers. **Remove the dependency** (also removes it from `serverExternalPackages`).
- **postcss (high ×2):** via Next, build time. Upgrade Next within 15.x.
- **zod 3.25.76 (high):** runtime; mitigated by QA-003. Upgrade to ≥ 4.6.6; the `zod/v4` import path is unchanged.
- **`@anthropic-ai/sdk: "latest"`:** reproducible only through the lockfile. Pin a version range.
- CI gates on critical and warns on high.

### QA-015 · P3 · Error messages not announced · Fixed
`code-workspace`, `defend-button`, `generate-project`, `passport-shares`, `regenerate-roadmap` and `session-buttons` rendered failures as plain text (WCAG 2.2 · 4.1.3 Status Messages). They now use `role="alert"`, with no visual change.

### QA-016 · P3 · Primary button contrast
White on the brand orange is 3.6:1. Carried over from Persona 07 as an owner decision; not changed under the design freeze.

### QA-017 · P3 · Email sign-in
`/api/session/email` returns Supabase's error text verbatim, which may let someone discover which emails have accounts. Rate limit added (5/min per address); the message should become generic. Supabase mode only.

### QA-018 · P3 · Rate-limit store
`lib/obs/ratelimit.ts` is in-memory per instance. On Vercel, `x-forwarded-for` / `x-real-ip` are set by the platform. On other hosts they are client-controlled, so a proxy must overwrite them. Move to a shared store (Supabase table or Redis) for production.

### QA-019 · P3 · Quality gates
No CI existed and no linter is configured. `.github/workflows/ci.yml` is added (see AUTOMATION.md) but **has not run on GitHub yet**: it is uncommitted. Linting needs an ESLint config (`next lint`) and a first clean-up pass; not added, to avoid a large unrelated diff.

### QA-020 · P3 · Preview deployments
`seedSecret()` throws only when `isProduction()`. Preview or staging deployments fall back to the public development secret, so their hidden datasets are predictable. Require `SEED_SECRET` on every deployed environment.

### QA-021 · P4 · `REPLACE` keyword
`lib/grader/guard.ts` forbids the word `replace` (meant for `REPLACE INTO`), which also blocks the `replace()` string function that data-cleaning answers may reasonably use. Reported, not changed (assessment rule, Persona 04). Note: if allowed, `replace()` amplification is still bounded by QA-005.

## Checked and found sound (no defect)

Cross-student access to results, vivas, viva actions, AI explanation, attempts and export (404, nothing leaks). Mass assignment of scores, levels, identities and evidence (ignored; Zod strips unknown keys). Six concurrent submits of one attempt (one submission, no duplicate evidence). Malicious SQL: `ATTACH`, `PRAGMA`, multiple statements, DML, `load_extension`, recursive CTE (rejected by the guard); five-way cross join (time limit); dataset intact afterwards. Private Passport is invisible and unverifiable. Public surfaces do not expose account ids. Hidden expected rows, seeds and answer keys are absent from client bundles (`assess:bundle-check`). No secrets in the working tree or git history. Read-only demo cannot write. Elevated endpoints refuse when unconfigured. Erasure removes the public Passport and its claims.
