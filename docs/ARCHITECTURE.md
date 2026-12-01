# Meritly: architecture and decisions

## Layout

```
app/                 Next.js App Router pages + route handlers (thin: validate with Zod, call services)
lib/engine/          evidence ladder, gaps, readiness, roadmap scheduler, graph, profile parser  (pure, tested)
lib/grader/          guard, sql.js runners (Node worker / Web Worker), compare, hidden-test harness, audit witnesses
lib/tasks/           QuickKart generator + oracle + hidden tests, task catalog, audit, taste tasks, project library
lib/market/          adapters (linkedin, manual), scrub, normalise/dedupe, taxonomy map, rule extractor, weights, snapshots
lib/llm/             router (tiers, cache, retry, fallback, rate limit, call log), guards, versioned prompts
lib/db/              Repo interface + Supabase and local-file implementations, viewer/session
lib/services/        server flows used by routes/pages (grading → evidence, viva, roadmap, projects, market data)
scripts/             run-scraper, ingest-jds, extract-jds, build-graph, seed-demo, llm-stats
data/                taxonomy, committed structured JDs, market snapshots (raw scraper output is gitignored)
```

## Grading engine

- **Generator** (`lib/tasks/quickkart/generate.ts`): `generate(seed, traps)` is deterministic (mulberry32). Each trap can be switched on alone: duplicates, NULL customer, NULL discount, cancelled orders, refunds (`none | single | multi`), one negative unit price. When a trap is on, it is guaranteed to appear in October 2026.
- **Oracle** (`oracle.ts`) is TypeScript and never runs SQL. It also takes "mistake toggles" (fan-out, per-item discount, NULL dropping, no dedup…) that reproduce common wrong answers. The grader uses these only to write exact diagnosis hints ("signature match").
- **Trap-isolated hidden tests** (`hidden-tests.ts`): each test runs the student's query on 3 hidden seeds, on a dataset where **only one trap** is on, and is tagged with the competency that trap tests. A failure therefore identifies one mistake. `t*_full` (all traps) is an end-to-end test and is deliberately **untagged**, so it can't penalise competencies twice.
- **Visible seed** = every trap except multi-row refunds. Sample data rarely shows every edge case, which is exactly why ChatGPT-style T2 queries pass "Run" and fail the hidden fan-out test.
- **Runner**: sql.js runs in a `worker_threads` worker (server) or a Web Worker (browser). sql.js is synchronous, so the 2-second limit is enforced by **terminating the worker**. Only a single SELECT/WITH is allowed (no DDL/DML/PRAGMA/ATTACH/RECURSIVE), the row cap is 5,000, and every run gets a fresh in-memory DB.
- **Comparison**: order-insensitive, case-insensitive column matching, extra columns ignored, float tolerance 0.01.
- **Signed seeds**: the task page issues `seed` + `HMAC(user, seed)`; submit rejects unsigned seeds, so a client can't choose a seed whose answers it precomputed.
- **Audit witnesses** (`lib/grader/audit-witness.ts`, server-only): D1 → NULL-discount-only data, D2 → multi-refund-only data, D3 → cancelled-only data. Tested: fixing D2 alone passes only the D2 witness. The defect answer key never ships to the browser.

## Decisions (choices made where the brief was ambiguous)

1. **Two storage backends.** Supabase (Postgres + anonymous auth + RLS) when configured, otherwise a local JSON store (`.data/db.json`) with an httpOnly session cookie and a recovery key for "re-login". Same `Repo` interface, so the demo path works with zero setup. Vercel needs Supabase (its filesystem is not persistent).
2. **Schema additions (before P3):** `evidence.outcome` (`claimed|passed|failed|verified`) and `evidence.source_kind` make "demonstrated weakness" and "AI-verified" explicit instead of overloading `level`. `submissions.kind/meta` holds audit marks, hints and project briefs. `llm_calls` stores the call log used for rate limiting and stats. `profiles.target_weeks`, `display_name` and `is_demo` were also added.
3. **No API key ⇒ honest degradation.** JD extraction falls back to a deterministic rule extractor (`extraction_method: "rules"`, shown in the UI). Roadmap, project and taste wording use templates. Viva questions use grounded templates that quote the submission. Rubric and viva **scores are "unavailable" and grant no evidence**. Nothing is faked.
4. **No temperature 0.** The Claude 5.5-family models reject non-default `temperature`. The double judge uses two independent runs with **shuffled criterion order** (deterministic shuffle). The final per-criterion score is the lower of the two. Thinking is disabled (`disabled` on Haiku 5.5, `between_tools` on Sonnet 5.5) to keep within the output budgets (extraction 1.5k, rubric 600, viva 400).
5. **T2 definitions.** Each QuickKart order is fulfilled by one category store (so "net revenue by category" is well defined). Orders containing a negative unit price are excluded entirely (consistent with T1). Discounts and refunds are attributed to the order's month.
6. **Competency weights.** Market weights are per canonical skill. A gradable competency gets `skill weight × share` (e.g. `sql.joins = SQL × 0.9`). Non-gradable skills stay as one node and are shown as "not gradable yet".
7. **Weight normalisation.** `weight = min(100, 100 × Σ(r·a·d) / Σ d)`. Max possible per JD = required with no assessment bonus, so the 1.5 assessment bonus can push a skill to the cap. Skills mentioned only in responsibilities get r = 0.3, as specified. This keeps many skills below the High threshold (60): the "critical unassessed" count is small, by design rather than tuned.
8. **Rubric → evidence.** A writing competency reaches L2 when its criteria average ≥ 1.5/2 (≥ 75%) and confidence is not low. The T3 "150 words" part is checked by rule: over the limit scores 0 on that criterion.
9. **Viva pass** (≥ 12/18, no low-confidence turn) writes L3 only for competencies at L2 **on that submission**.
10. **Generated projects** reuse an existing task's rules and hidden tests on a fresh signed seed, plus a FAST-tier brief. Finishing one produces evidence, not a checkbox.
11. **Snapshot diff.** The two scrape rounds (same day, ~30 minutes apart) were built as two snapshots, so the diff on `/market` compares two real data batches, not a backfill.
12. **Market data at runtime** comes from the committed files. `build-graph` also upserts to Supabase (`jds`, `market_snapshots`) when it is configured.
13. **Cut items (per the brief's cut order):** L1 concept checks. Nothing grants L1 today; the state still exists in the engine.
15. **Role classifier fix (pre-submission).** The title rules ended in ``, so stems such as "data scien" and "react" never matched "Scientist" or "REACTJS", and underscores blocked word boundaries. 33 in-scope postings had been filed as "other" (role total 113). After the fix the role total is 146 (DA 62, Backend 28, AI/ML 35, Frontend 21) and 9 genuinely out-of-scope postings remain. Tested in `tests/classify.test.ts`.
16. **Salary text needs a pay keyword.** A currency amount alone no longer counts, and benefit and company-financial lines (gift, insurance, revenue, crore, bonus…) are rejected. This removed three false positives, including "anniversary gift of INR 1500". Tested in `tests/salary.test.ts`.
17. **Provenance on every market number.** `sourceInfo(role)` → one line: source, retrieval date, n, posting window and extraction method. It is shown on the landing, market, discover, gaps, roadmap, passport and paste-a-JD views.
18. **Taste tasks are labelled "initial fit, not evidence"** and never write to the ledger.
19. **Demo journey.** `pnpm seed` runs Priya through: T1 pass → T2 fan-out fail → T3 (scored only with a key) → audit 2/3 → roadmap v1 → T2 retest on a new dataset (7/7) → roadmap v2, whose reason the engine computes → viva (only with a key). `/journey` renders this timeline from the stored records.
20. **Live AI check.** `/how-it-works` → "Run a live AI check", or `pnpm ai:check`: one uncached FAST-tier extraction of a fixed sample JD, showing model, latency, tokens and how many skills the quote guard dropped.
14. **Fonts** are self-hosted (`next/font/local`) because build-time Google Fonts fetching was flaky.

## LLM layer

- Tiers: FAST = `LLM_FAST_MODEL` (default `claude-haiku-5-5`), JUDGE = `LLM_JUDGE_MODEL` (default `claude-sonnet-5-5`).
- Every call: structured output via `zodOutputFormat` → Zod re-validation → one retry with the validation error appended → `invalid_output` (graceful). Provider error or timeout falls back once to the other tier.
- Cache key: `sha256(prompt_version + model + normalised input)` in `llm_cache`. JD extraction runs in batch and is never repeated at runtime.
- Rate limit: 30 non-cached calls per session per hour (`LLM_SESSION_LIMIT_PER_HOUR`), with a friendly message.
- Prompts are versioned modules in `lib/llm/prompts/` (`extract-jd@1`, `rubric@1`, `viva@1`, `phrasing@1`).

### Cost / latency

No LLM calls have been made in this repository's environment yet (no API key was available when the snapshot was built), so there are no measured numbers. After running with a key, paste the output of `pnpm llm:stats` here. The same table is live at `/how-it-works`. List prices used for estimates: Haiku 5.5 $0.10 / $0.50 per MTok in/out, Sonnet 5.5 $2 / $10.

## JD extraction hand audit (rule-based extractor)

10 Data Analyst JDs (every 5th ingested posting) were checked against their source lines. Unit: one extracted skill entry (skill + required/preferred/mentioned class).

| Version | Correct entries | Accuracy |
|---|---|---|
| Rules v1 (first-match, section-only cues) | 59 / 80 | 74% |
| Rules v2 (strongest classification across all lines, sentence-level "preferred/plus" override, degree lines skipped, generic aliases removed, "Must Haves" heading) | 73 / 78 | **94%** |

Remaining errors in v2: "Mathematics" from a degree-field line (1), "data modeling" mapped to ETL (1), "big data sources" mapped to Big data (1), and a class error in each of two JDs ("as required by stakeholders" read as a requirement cue; "data accuracy" in responsibilities classed as required). Experience-years was checked on the 4 JDs where the text showed it: 4/4 correct. No evidence spans failed the substring guard (0 dropped across 155 JDs).

## Tests

- `pnpm test`: 70 Vitest tests: oracle (5 hand-computed cases), generator determinism and trap isolation, guard (DDL/DML/multi-statement/recursive), comparison, hidden tests (reference passes all; fan-out query fails exactly the fan-out trap + end-to-end; hard-coded answer fails hidden seeds; 2-second kill), audit witnesses, evidence ladder, gaps/readiness, roadmap (prerequisites, packing ≤ hours/week, retest ordering, re-plan reasons, weight-shift trigger), market (PII scrub, dedupe, freshness, mapping, span guard, weights, diff), LLM guards (fabricated quote rejected, disagreement → low confidence), the brief's 3 sample inputs.
- `pnpm e2e`: Playwright: onboarding → T1 → hidden tests → gaps → roadmap → viva; demo is read-only; private passport hidden.
