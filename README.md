# Meritly

### Aptitude meets applicability

**Real job descriptions become practical work tasks. Meritly grades what a student can actually do, keeps the evidence, and shows where they stand, what to do next, and what they have proved.**

> ChatGPT can tell you you're ready. Meritly shows you whether you are.

▶ **Demo video:** _add link before submission_ · **Live app:** _add Vercel URL_ · Built for the UnsaidTalks "AI-Powered Career Development Platform" challenge.

---

## The problem

<!-- Fill in what each figure measures, with the source link and publication date, before submitting. -->
- **Indeed Fresher Hiring Report 2026:** 70% / 49% / 61% _(add what each figure measures + link)_
- **India Skills Report 2026:** 56.35% employability (Mercer Mettl's Graduate Skill Index 2025 reports 42.6%) _(add links)_
- **NASSCOM–Indeed, May 2026:** 86% say AI has changed roles _(add link)_

Students get confident claims from chatbots and generic courses, but no evidence of what they can do, measured against what jobs actually ask for.

## The proof loop

```
Real JDs ──► Competency graph ──► Work-sample task ──► Hidden-test grading (deterministic)
                                                              │
Passport ◄── New evidence ◄── Viva / AI-output audit ◄── Evidence-producing roadmap ◄── Gap map ◄── Evidence ladder
```

1. **Market**: 155 fresher-level JDs scraped from LinkedIn (29 Nov 2026), turned into a weighted competency graph per role. Every weight links to the JDs behind it. You can paste any JD and see which of its requirements you have evidence for.
2. **Assess**: 5–12 minute SQL tasks on messy "QuickKart" data. Your query runs on **3 datasets you never saw**. Each hidden test switches on exactly one trap (duplicates, NULLs, refund fan-out…), so a failure names one mistake.
3. **Evidence ladder**: L0 claimed → L1 recalled → L2 applied → L3 defended, with **AI-verified ✓** as a separate badge. Unassessed, failed and stale are different states; claims count for nothing.
4. **Gap map**: "Demonstrated 61 · Coverage 39% · 1 critical unassessed". Never a single "% job-ready". Every number opens the artefact behind it.
5. **Roadmap**: week by week, sized to your hours. Every item produces evidence (retests, graded projects, viva, audit).
6. **Viva + AI-output audit**: defend your own query against three questions that quote it, and find the bugs planted in an AI-written query.
7. **Passport**: a public, consent-gated page of levels, dates and the actual work.

## Where AI is used, and where it deliberately isn't

| Job | Who | Guard |
|---|---|---|
| JD extraction, paste-a-JD | LLM, FAST tier (`claude-haiku-5-5`) | Every skill must quote the JD verbatim or it is dropped. Batch, cached. Rule-based fallback. |
| Roadmap wording, project briefs, taste-task reasons | LLM, FAST tier | May not add, remove or reorder items (IDs validated one-to-one). Template fallback. |
| T3 written answer, audit explanations | LLM, JUDGE tier (`claude-sonnet-5-5`) | Analytic rubric; verbatim evidence quotes; two independent runs; disagreement → low confidence → no evidence upgrade |
| Viva questions + scoring | LLM, JUDGE tier, streamed | Questions must quote the submission (verified); grounded template fallback; double-judged |
| **SQL grading, defect detection, dataset generation** | **Deterministic** | sql.js + TypeScript oracle, trap-isolated hidden tests, witness datasets |
| **Market weights, evidence levels, readiness, roadmap scheduling** | **Deterministic** | Pure, unit-tested functions |

Cost and latency are logged per call (`llm_calls`) and shown at `/how-it-works`, or run `pnpm llm:stats`. **This repo's current snapshot was built without an API key**, so extraction is rule-based and labelled as such. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the hand-audited accuracy (94% of skill entries correct on a 10-JD sample).

## Data provenance

- **Collected:** 29 Nov 2026, two throttled rounds (11:14–11:44 UTC) using the open-source [`linkedin-jobs-api`](https://github.com/VishwaGauravIn/linkedin-jobs-api) package (LinkedIn guest search: India, "entry level", "past month"). The package waits 2–3 s between pages and 1–1.5 s between descriptions, backing off on HTTP 429; our runner adds 30 s between queries.
- **Pipeline:** 328 raw postings → 50 duplicates removed (11 near-duplicates at Jaccard ≥ 0.85) → 123 non-fresher postings dropped (senior titles, > 2 years' experience) → **155 kept**: Data Analyst 50, Backend 21, AI/ML 22, Frontend/Full Stack 20, other 42. Posted 30 Oct – 29 Nov 2026.
- **Committed:** `data/jd/jd_structured.jsonl` holds title, company, location, dates, URL, extracted competencies and a PII-scrubbed excerpt of at most 200 characters. **Not committed:** raw scraper output and full JD text (`data/jd/raw/` is gitignored). Emails, phone numbers, profile links and recruiter names are scrubbed (tested).
- **Snapshots:** `data/market/snapshots.json` keeps every build, so the market page shows a real diff between the two scrape rounds (e.g. "+18 Data Analyst JDs; Python 58 → 50"). The app runs from this committed snapshot with no scraper and no database.

## The brief's 7 capabilities

| Capability | Where |
|---|---|
| Discover career paths | `/discover`: 3 four-minute taste tasks + role cards built from real JDs; deterministic ranking. Handles "Not sure". |
| Assess skills | `/assess`: hidden-test work samples; `/audit`; `/viva` |
| Identify skill gaps | `/gaps`: evidence heatmap (AI-verified as its own column), priority = weight × severity |
| Personalised AI roadmap | `/roadmap`: week-by-week table (Timeline · Focus · Activity · Evidence required · Status), sized to your hours and weeks |
| Discover practical projects | "Generate a project": new seeded dataset + brief, graded by the same hidden tests |
| Track progress | Append-only evidence ledger; statuses recomputed live; the roadmap re-plans and says why |
| Prepare for opportunities | Paste-a-JD evidence match, viva practice, public passport |

The brief's sample inputs can be typed into the onboarding quick-fill (a deterministic parser, no AI): *"B.Tech CS 2nd year, interests AI and problem solving, skills Python and basic maths, goal Not sure"*, *"Full Stack Developer with HTML, CSS and JS"*, *"AI/ML Engineer with Python and maths, 10 hours a week, 12 weeks"* (all covered by tests).

## Setup

```bash
pnpm i
cp .env.example .env.local      # every key is optional
pnpm seed                       # creates demo persona Priya by running the real grader
pnpm dev                        # http://localhost:3000
```

- **No keys at all:** everything deterministic works, with a local file store (`.data/`). AI features show an honest "unavailable" state, and template/rule fallbacks are labelled.
- **`ANTHROPIC_API_KEY`:** turns on LLM extraction, rubric/viva judging and phrasing. Models are set with `LLM_FAST_MODEL` / `LLM_JUDGE_MODEL`.
- **Supabase** (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`): run `supabase/migrations/0001_init.sql`, enable *Anonymous sign-ins*, then `pnpm seed`. Required for Vercel, whose filesystem is not persistent.
- **`SEED_SECRET`:** HMAC secret for attempt datasets (set it in production).
- **Refresh market data:** either the Apify LinkedIn actor (`APIFY_TOKEN` + `APIFY_ACTOR_ID` in `.env.local`, run input in `scripts/apify-input.json`): `pnpm scrape:apify` (or `pnpm scrape:apify -- --dataset <id>` to download an existing run's dataset without paying for a new run); or the `linkedin-jobs-api` runner (`pnpm scrape`, `pnpm scrape -- --round 2`). Then `pnpm market` (ingest → extract → graph). Scripts read `.env.local` automatically.
- **Tests:** `pnpm test` (Vitest: 70 tests covering engine, grader, market, guards, parser) · `pnpm build && pnpm e2e` (Playwright happy path; `E2E_BASE_URL=… pnpm e2e` against a deployment).

## AI tools, APIs, models and services used

- **Anthropic Claude API** (`@anthropic-ai/sdk`): `claude-haiku-5-5` (FAST tier), `claude-sonnet-5-5` (JUDGE tier).
- **Claude Code** (Anthropic) was used as a coding assistant to build this project.
- **LinkedIn public job listings** via the `linkedin-jobs-api` npm package (scraper).
- **Supabase** (Postgres, anonymous auth, RLS) · **Vercel** (hosting).
- **sql.js** (SQLite/WASM) · Next.js 15 · Tailwind CSS 4 · Monaco Editor (`@monaco-editor/react`, loaded from jsDelivr) · Recharts · Zod · Vitest · Playwright.
- Fonts: Bricolage Grotesque, IBM Plex Sans/Mono (SIL OFL, self-hosted).
- Free learning resources linked in roadmaps: SQLBolt, Mode, Kaggle Learn, SQLite docs, Microsoft Learn, and others (see `lib/tasks/projects.ts`).

## Limitations (honest)

- **One full role.** Only Data Analyst has graded work samples. The other roles get market maps and roadmaps, and Meritly never pretends to have assessed them.
- **AI scoring is uncalibrated.** The rubric and viva judges are guarded (verbatim quotes, double judging, low-confidence holds) but have not been calibrated against human graders.
- **The current market snapshot uses rule-based extraction** (no API key at build time). Its hand-audited accuracy is in `docs/ARCHITECTURE.md`. Rebuild with a key to use the LLM extractor.
- **Small, single-day sample** (155 JDs, India, LinkedIn only) with recency decay. It is a signal, not a census.
- **Evidence is not a hiring guarantee.** It shows what someone did, on which tasks, when.
- L1 concept checks were cut (per the brief's cut order).
