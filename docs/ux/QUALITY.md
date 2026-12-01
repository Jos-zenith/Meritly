# Product experience: implementation, quality report and handover (Persona 07, deliverables C, D, E)

State on 1 Dec 2026. Nothing is committed. Audit: [AUDIT.md](AUDIT.md). Design contract: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## 1. Results

| Check | Baseline (before Persona 07) | After |
|---|---|---|
| Unit tests | 341 / 341 | **351 / 351** (+10: design freeze, dashboard view-model) |
| End-to-end | 9 / 9 | **14 / 14** (+5: mobile layout & navigation, Home with real activity, level explanations, not-found design, keyboard focus; 4 existing tests updated for Home after onboarding) |
| Typecheck · build · hidden-content bundle check | pass | pass |
| Pages with horizontal overflow at 390 px | 6 | **0** |
| Heading-level skips | 15 | **0** |
| Interactive targets < 24 px on mobile (standalone) | 77 | **2** (remaining: two links inside sentences, which WCAG 2.2 exempts) |
| Unnamed controls · images without alt · console errors | 0 · 0 · 0 | 0 · 0 · 0 |

Measured by `pnpm ux:capture` (96 full-page captures: anonymous, freshly onboarded, active and demo students × desktop 1280 / tablet 820 / mobile 390) and compared with `pnpm ux:compare baseline after` (exits 1 if anything got worse). Screenshots: `docs/ux/baseline/` and `docs/ux/after/`. No pre-existing failures; no regressions remain (two found during the work and fixed: a root loading boundary that turned 404 pages into 200, and a lengthened tag that overflowed on mobile).

## 2. Visual identity preservation

- `tests/ux/design-freeze.test.ts` asserts the palette (all 14 colour tokens), font families and weights, display type rules, card radius and offset shadow, tag shape, inputs, focus ring and button variants. It passes.
- The only rendered change to an existing component: **solid tags** now fill with their tone's existing `-ink` token instead of the base tone, a contrast correction (white text from 2.1–4.0:1 up to ≥ 5.2:1). No new colour.
- New UI (Home, level legend, error / not-found pages, nav active state) is built only from kit components and existing tokens. Before/after screenshots are side by side in `docs/ux/`.
- **Owner decision pending:** the primary button's white-on-orange text is 3.6:1 (AA needs 4.5:1 at that size). Not changed, because it is the brand's main colour. Options are in DESIGN_SYSTEM.md.

## 3. What changed for students

| Area | Change |
|---|---|
| **Home** (`/dashboard`, new, first nav item; onboarding lands here) | Pathway and readiness state; the engine's next step with "why first" and "done when"; requirements met in counts; Passport status; top 3 gaps with links to their explanation; recent assessments with real results; demonstrated competencies (accepted evidence only), plus attempted-not-yet and pending-review lists; next two open roadmap items; viva state (none / available / in progress / completed, with the review caveat). Plain "no activity yet" state that says no evidence is not inability. All from `userState` (Persona 06); view-model in `lib/ux/dashboard.ts` is presentation only and unit-tested. |
| Navigation | Home replaces Journey (kept as "Your full history", linked from Home); `aria-current` with the existing hover style as the active style; wraps onto two rows on mobile instead of hiding items in a sideways scroll; 32 px targets. |
| Journey | Hardcoded "Next step: defend the retest in a viva … API key" removed; shows the engine's real next step. |
| Landing | Copy matches the product (adaptive viva with L3 after review; gap map with critical-first requirements and no percentages). |
| Levels | Plain-language L0–L3 legend (from the proficiency model) on the gap map, results and Passport; "Level 1 now · level 2 required" instead of "L1 / target L2"; rule versions moved into "Technical details". |
| Assess | Canonical competency names instead of raw ids; pathway-aware notice (Backend / AI-ML students are pointed to their code assessment). |
| Roadmap | "Start here" shows the next three open items (previously a completed item could carry "Now"). |
| Viva | Pass wording says L3 needs review; a failed question request shows a clear error with "Reload this viva" instead of hanging; draft answers survive reloads; long code scrolls inside its box on mobile. |
| Errors | `not-found` and `error` pages in Meritly's design with a way home (404 status preserved). |
| Mobile | Responsive grids shrink (`grid-cols-1` defaults, `min-w-0`), wrapping taste-task answers and schema lines; overflow eliminated on onboarding, profile, Discover, SQL workspace, viva. |
| Accessibility | Solid-tag contrast; heading levels (top-level card titles render as `h2`, same style); 24 px minimum targets for standalone links, summaries and small buttons; keyboard focus order verified (brand → nav). |

## 4. Engineering notes

- No business rule moved into the frontend: Home, gap map, Passport and results read the evidence engine's outputs; `capFor` is the only rule helper used in views, to display the level a pass counts at.
- `CardTitle` gained an optional `as` heading prop (default unchanged). New shared modules: `components/main-nav.tsx`, `components/level-legend.tsx`, `lib/ux/dashboard.ts`, `lib/ux/links.ts` (roadmap link helper, de-duplicated from the roadmap page).
- No new dependencies. Capture tooling reuses Playwright: `playwright.ux.config.ts`, `e2e-ux/capture.spec.ts`, `e2e-ux/overflow.spec.ts` (diagnostic, skipped unless `UX_DIAG=1`), `scripts/ux/compare.mjs`.
- A root `loading.tsx` was tried and removed: it made Next stream every page, which turned `notFound()` into HTTP 200. Add loading boundaries per route only where the route never calls `notFound()`.

## 5. Not done / open

| Item | Why |
|---|---|
| Primary-button contrast | Owner decision (brand colour) |
| "Market" nav always opens Data Analyst | Low impact; reachable via Discover; needs the profile in the layout |
| Code attempts in progress (queued/executing) on Home | The repository has no "list my attempts" contract; Home shows completed work and viva progress only |
| Component tests | The repository has no React component test runner; components are covered by e2e and view-model unit tests rather than adding a dependency |
| Visual pixel-diffing | Captures and measured facts are compared; pixel diffs are not automated (pages intentionally changed) |
| Tablet-specific bugs | None measured; tablet captures are in the set |

## 6. Changed files (Persona 07)

New: `app/dashboard/page.tsx`, `app/error.tsx`, `app/not-found.tsx`, `components/main-nav.tsx`, `components/level-legend.tsx`, `lib/ux/dashboard.ts`, `lib/ux/links.ts`, `tests/ux/design-freeze.test.ts`, `tests/ux/dashboard.test.ts`, `e2e/experience.spec.ts`, `playwright.ux.config.ts`, `e2e-ux/capture.spec.ts`, `e2e-ux/overflow.spec.ts`, `scripts/ux/compare.mjs`, `docs/ux/*`.
Modified: `app/layout.tsx`, `app/globals.css` (solid tags), `components/ui/kit.tsx` (`CardTitle as`, FilterBar grid), `app/(marketing)/page.tsx`, `app/journey/page.tsx`, `app/roadmap/page.tsx`, `app/gaps/page.tsx`, `app/assess/page.tsx`, `app/discover/page.tsx`, `app/viva/[submissionId]/page.tsx`, `app/results/[submissionId]/page.tsx`, `app/assess/code/[assessmentId]/page.tsx`, `components/onboarding-form.tsx`, `components/viva-chat.tsx`, `components/requirement-table.tsx`, `components/passport-view.tsx`, `components/assessment-result.tsx`, `components/sql-workspace.tsx`, `components/sql-editor.tsx`, `components/taste-tasks.tsx`, `components/session-buttons.tsx`, `components/market-explorer.tsx` and the other components whose responsive grids gained `grid-cols-1`, `lib/tasks/projects.ts` (viva rule text), `e2e/happy-path.spec.ts`, `e2e/backend.spec.ts`, `package.json` (`ux:capture`, `ux:compare`). No database migration.
