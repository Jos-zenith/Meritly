# Baseline quality report (Persona 08, deliverable A)

Measured on 1 Dec 2026 **before any Persona 08 change**, on the working tree as Persona 07 left it (uncommitted; the repository holds one commit). Local: Windows 11, Node 22.17.1, pnpm 10.28.2.

## 1. What already passed

| Check | Result | Time |
|---|---|---|
| Typecheck (`tsc --noEmit`) | clean | — |
| Unit + integration (Vitest) | **351 / 351** in 24 files | ~66 s |
| Production build | OK | ~82 s |
| End-to-end (Playwright) | **14 / 14** | ~42 s |
| `assess:bundle-check` (hidden content in client bundles) | pass | — |
| `assess:validate`, `evidence:validate`, `ai:eval` (offline) | exit 0 | — |

These are trustworthy as far as they go: the tests assert real behaviour (database tests run the real migrations), and Personas 04–07 documented their method. They were re-run here, not taken from earlier reports.

## 2. What was missing

| Gap | Consequence |
|---|---|
| No CI pipeline | Nothing stops a regression from being pushed |
| No linter configuration | Style and some bug classes unchecked |
| No adversarial tests | IDOR, mass assignment, races, abuse, headers, body size never exercised over HTTP |
| No load or resource testing | Throughput and memory behaviour unknown |
| No checks over the stored data | Integrity rules tested on fixtures only, never on accumulated data |
| `pnpm audit --prod`: 29 advisories (1 low, 15 moderate, **13 high**, 0 critical) | See QA-014 |
| No external service ever exercised: AI provider, Judge0, Supabase | Everything around them verified only with doubles or PGlite |
| Live deployment = first commit | None of Personas 02–07's work is live |

## 3. Risks identified at baseline (then tested)

Unsigned local-mode identity cookie plus restore-by-id (QA-008); `/api/ai/check` without a limit (QA-001); unbounded request bodies (QA-003); SQL worker without memory limits (QA-005); no security headers (QA-004). Each was then reproduced or ruled out by test. Results are in [DEFECTS.md](DEFECTS.md).

## 4. After Persona 08

| Check | Baseline | After |
|---|---|---|
| Unit + integration | 351 / 351 | **361 / 361** |
| End-to-end | 14 / 14 | **28 / 28** |
| Data invariants | — | 10 rules, 0 violations (368 students at the final run) |
| Secret scan | — | clean (tree and history) |
| CI | none | `.github/workflows/ci.yml` (not yet run on GitHub) |
| Typecheck · build · content gates | pass | pass |
