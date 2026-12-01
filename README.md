# Meritly

**Aptitude meets applicability.** Meritly turns real job descriptions into graded work samples and keeps a verifiable record of what a student has actually demonstrated.

> ChatGPT can tell you you're ready. Meritly shows you whether you are.

**Demo video:** _add link_ · **Live app:** _add URL_ · Built for the UnsaidTalks "AI-Powered Career Development Platform" challenge.

## Project Overview

Students preparing for their first tech job get plenty of advice and almost no evidence. Entry-level job descriptions ask for specific, testable things: clean SQL on messy data, explaining a number to a stakeholder, spotting what an AI tool got wrong. Meritly tests exactly those things, grades the result in code, and turns each pass into evidence.

```
Real JDs ─► Competency model ─► Work sample ─► Hidden-test grading (deterministic)
                                                        │
Passport ◄── Readiness ◄── Gap map ◄── Evidence ◄── Viva / reviewed AI evaluation
                              └──► Roadmap (re-plans when evidence changes)
```

## Key Features

| Capability | What Meritly does |
|---|---|
| Discover career paths | Role maps built from 146 real fresher job descriptions, with source, date and sample size on every number. Unsure students start with three 4-minute taste tasks. |
| Assess skills | SQL work samples graded on hidden datasets the student never sees; each hidden check isolates one trap (duplicates, NULLs, refund fan-out). Equivalent solutions pass. Backend and ML code assessments run when an execution service is configured. |
| Identify skill gaps | A readiness state per pathway (for example "Building foundations"), explained with counts and critical requirements first, never a percentage. Missing evidence is shown as "not yet demonstrated", not as inability. |
| Evidence levels | L1 Foundational · L2 Independent application · L3 Strong and transferable. Foundation tasks cap at L1; L3 needs a defended viva accepted by a reviewer. |
| Personalised roadmap | Week by week, sized to the student's hours. It re-plans itself when new evidence arrives and says why. |
| Viva | An adaptive oral defence that quotes the student's own submission and probes the checks they failed. |
| Passport | Shareable, consent-gated claims, each with an id anyone can verify; share links can be revoked. |

**Try it:** click **Try as Priya** on the home page for a read-only demo account produced by the real grader.

## Tech Stack

- **App:** Next.js 15 (App Router), TypeScript (strict), Tailwind CSS 4, Monaco editor
- **Data and auth:** Supabase Postgres with row-level security (migrations in `supabase/migrations`), or a local file store for development
- **Grading:** sql.js (SQLite in WebAssembly) in worker threads with time and memory limits; Judge0 for code assessments
- **AI:** Anthropic Claude via `@anthropic-ai/sdk`, behind a provider seam with Zod-validated outputs
- **Quality:** Vitest (361 tests, including migrations run on PGlite), Playwright (28 end-to-end, journey and security tests), GitHub Actions CI
- **Hosting:** Vercel and Supabase

## How to Run

Requires Node 22 and pnpm.

```bash
pnpm install
cp .env.example .env.local   # every key is optional for local use
pnpm seed                    # creates the demo account "Priya" by running the real grader
pnpm dev                     # http://localhost:3000
```

| Command | Purpose |
|---|---|
| `pnpm test` | Unit and integration tests |
| `pnpm build && pnpm e2e` | End-to-end tests against a production build |
| `pnpm typecheck` | TypeScript |
| `pnpm qa:invariants`, `pnpm qa:secrets` | Data-integrity rules over the store; secret scan |
| `pnpm ai:check` | Live check of the AI connection |

- **Without keys**, everything deterministic works: tasks, grading, gap map, roadmap and Passport. AI features show a clear "unavailable" state instead of invented results.
- **`ANTHROPIC_API_KEY`** enables AI features. Set a spend limit with the provider first.
- **Deployment** needs Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, migrations 0001–0006 applied) and `SEED_SECRET` (32+ characters). The local store refuses to run in production. All variables are described in `.env.example`.

## AI Tools Used

AI reads and writes language; plain, tested code does the grading.

| Where | Model tier | Contribution | Guard |
|---|---|---|---|
| Reading job descriptions | Fast (Claude Haiku) | Requirements, preferred skills, ambiguities | Every mapping must quote the JD; the rule-based matcher wins conflicts |
| Roadmap wording | Fast | Explains why each step matters | May not add, remove or reorder steps; template fallback |
| Explanation review and viva scoring | Judge (Claude Sonnet) | Rubric scores with quoted evidence | Two independent runs; injected instructions flagged; results stay provisional until a person accepts them |
| Viva questions | Judge | Questions grounded in the student's own code | Quotes checked against the submission; template fallback |

**Never AI:** SQL grading, dataset generation, evidence levels, readiness, roadmap scheduling. The same answer always gets the same score.

**Building the project:** Claude Code (Anthropic) was used as a coding assistant throughout, under the author's direction and review.

**Data:** the job-description sample was collected on 29 Nov 2026 from LinkedIn public listings (India, entry level). That collector is now disabled because the site's terms prohibit scraping; refreshes use licensed sources (ESCO, NCO 2015; O\*NET and Adzuna adapters need keys). Only extracted fields and short PII-scrubbed excerpts are committed.

## Demo Link

- **Demo video:** _add link_
- **Live app:** _add URL_
- **Locally:** follow *How to Run*, then click **Try as Priya**.

## Project Structure

```
app/            Pages and API routes (Next.js App Router)
components/     React components; components/ui is the design-system kit
lib/            Domain logic, one folder per subsystem:
                  assessment, grader, evidence, ai, llm, intel, market, db, services, …
data/           Committed data: competency model, pathways, taxonomy, market snapshots, AI eval sets
supabase/       Database migrations (0001–0006)
scripts/        CLI tasks by area: market, intel, assess, ai, evidence, qa, ux, demo
tests/          Vitest unit and integration tests
e2e/            Playwright end-to-end, journey and security tests
e2e-ux/         Screenshot capture for UX reviews (separate Playwright config)
docs/           Design, verification and readiness reports; start at docs/README.md
```

## Status and limitations

A working MVP, verified locally, **not yet production-ready**. The release decision and its conditions are in [docs/qa/READINESS.md](docs/qa/READINESS.md). In short:
- The Supabase path and live AI have not been exercised in a deployed environment.
- Only the Data Analyst pathway is fully assessable.
- AI scoring is guarded but not calibrated against human graders.
- The market sample is small: 146 job descriptions, one day, India.
- Evidence shows what someone did; it is not a hiring guarantee.

More detail: [docs/README.md](docs/README.md).
