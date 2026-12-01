# Security assessment (Persona 08, deliverable C)

State on 1 Dec 2026. Reference frameworks: OWASP ASVS 4.0 (levels 1–2 where applicable) and the OWASP Top 10 2021. Method: code review of every route and the data layer, plus active tests against a local production build with controlled test students A (victim) and B (attacker). **No production system was tested.** Defect ids refer to [DEFECTS.md](DEFECTS.md).

What this assessment does **not** establish: the security of a real Supabase project (auth, RLS, storage), of the live deployment (QA-013), or of Judge0 and the AI provider in operation. It is not a penetration test or a compliance certification.

## 1. Results by area

| Area | Result | Evidence |
|---|---|---|
| **Authorisation, cross-student (IDOR)** | Pass | B requests A's results page, viva page, viva start / question / answer, AI explanation, attempt submit and export: all 404 or refused; nothing of A's in B's export; A's grade unchanged afterwards (`e2e/security.spec.ts`). Ownership is enforced server-side by the owner-scoped repository, not by hidden UI. |
| **Mass assignment / client-side grading** | Pass | Extra `grading`, `score`, `passed`, `level`, `user_id`, `evidence` fields on submit and profile are stripped by Zod. A wrong query with a forged 5/5 still shows 0 of 5. Profile claims stay L0 `claim` rows on A only; B's profile is unchanged. |
| **Evidence creation by clients** | Pass | No route accepts evidence. Local store: only server code writes. Supabase: migration 0003 removed client writes; RLS tests on PGlite (`tests/db`). |
| **Replay / duplicates / races** | Pass | Six concurrent submits of one attempt → one submission, one evidence row per competency. Replays return the same submission (`e2e/backend.spec.ts`). |
| **Injection (SQL tasks)** | Pass, after QA-005 | Read-only guard plus a fresh in-memory database per run. `ATTACH`, `PRAGMA`, multi-statement, DML, `load_extension`, recursive CTE rejected; cross joins stopped at 2 s; memory amplification stopped at 256 MB. The server stays responsive (≤ 20 ms event-loop lag while a worker runs). |
| **Input validation / body size** | Pass, after QA-003 | Zod on every body; bodies capped at 512 KB, streamed (413). |
| **Rate limiting / cost abuse** | Pass, after QA-001; residual QA-018 | Per user and per address; AI check limited. In-memory per instance. |
| **Authentication (local mode)** | Accepted for local only (QA-008) | Unsigned bearer id; no server-side invalidation. The local store refuses production. |
| **Authentication (Supabase mode)** | Not tested live (QA-010) | Code path: anonymous sign-in, email link upgrade, magic-link sign-in, `auth.getUser()` server-side. Session expiry and invalidation are Supabase's; verify on staging. |
| **Session cookies** | Pass, after QA-002 | `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS. Lax plus JSON-only APIs: cross-site form posts carry no session cookie in current browsers (CSRF). |
| **Security headers** | Pass, after QA-004; residual: no script CSP | — |
| **Secrets** | Pass | No credential-shaped values in the working tree or git history (pattern scan, redacted output; `pnpm qa:secrets` in CI). `.env`/`.env.local` ignored; only `.env.example` tracked. No key reaches a client bundle (`assess:bundle-check`: 20 markers, including the API key names and AI prompts). Service-role client is server-only (`server-only` import). |
| **Assessment confidentiality** | **Fail (QA-007)** | Hidden expected rows, seeds and suites never reach the page or bundle (verified), but the T1/T2 reference solutions and hidden-test definitions are in the public repository. |
| **Hidden seeds** | Pass in production; QA-020 on previews | HMAC(`SEED_SECRET`, attempt id); production refuses to grade without a ≥ 32-character secret. |
| **Passport privacy** | Pass | Private passport: page says private, verify 404. Public: no account id, no raw answers (`e2e/backend.spec.ts`, `security.spec.ts`). Erasure removes page and claims (`e2e/journeys.spec.ts` F). Share links revocable, tokens hashed. |
| **Error messages** | Pass (QA-017 open for email sign-in) | The handler returns a safe message plus request id; internals go to the structured log only. |
| **Debug / elevated endpoints** | Pass | `/api/jobs/drain` and the Razorpay webhook refuse without secret or signature (401/503). `/api/ai/check` is diagnostic only, now limited. No other debug routes. |
| **Dependencies** | 13 high, 0 critical (QA-014) | See DEFECTS.md. |
| **Logging** | Pass with note | Structured JSON logs carry actor ids and request ids, never request bodies or keys. Account ids in logs double as local-mode recovery keys (QA-008): treat local-mode logs as sensitive. |

## 2. Supabase / database review (static)

From the migrations (0001–0006) and the PGlite tests: RLS enabled on every user table; students read their own rows; writes go only through `security definer` RPCs (`record_submission[_v2]`, `finish_viva`, `claim_jobs`, `erase_user`) with `search_path` pinned. Evidence and AI evaluations are append-only by trigger, even for the service role (except `review_status`). Payments are service-only. No storage buckets are used. **Apply 0005 and 0006 before deploying the current code** (Personas 05–06). None of this has run on a real project (QA-010).

## 3. Active tests (reproducible)

`pnpm build && pnpm e2e e2e/security.spec.ts` (8 tests) against a local server. The spec refuses non-local targets unless `QA_STAGING=1` (`e2e/support/local-only.ts`).

| Test | Checks |
|---|---|
| cross-user access is refused by the server | IDOR on 8 surfaces, export isolation, private passport, grade integrity |
| client-supplied scores, levels and identities are ignored | Mass assignment on submit and profile |
| concurrent duplicate submissions | Race: 6 parallel submits |
| malicious SQL is rejected or contained | 7 attacks, server responsiveness, dataset integrity |
| oversized request bodies are refused | 8 MB body → 413 |
| public surfaces never expose a student's account id | Public Passport, share link, verify API |
| security response headers and session-cookie attributes | Headers, `HttpOnly`, `SameSite` |
| paid AI endpoints cannot be called without limit | Cookie-dropping abuse → 429 |

Unit-level: `tests/qa/sql-resources.test.ts` (memory watchdog), `tests/qa/ai-failures.test.ts` (deadline, outage), `tests/db/*` (RLS, grants, triggers on real migrations).

## 4. Before production (security)

1. QA-007: take answer keys out of the public repository; rotate T1/T2 dataset versions.
2. QA-010: run the db scenarios and `e2e/security.spec.ts` against a Supabase staging project.
3. QA-008: never run the local store publicly.
4. QA-018: shared rate-limit store; set a provider-side AI spend limit.
5. QA-014: remove `linkedin-jobs-api`, upgrade zod and Next, pin the SDK.
6. QA-004: nonce-based `script-src` CSP.
7. Rotate nothing: no secret was found.
