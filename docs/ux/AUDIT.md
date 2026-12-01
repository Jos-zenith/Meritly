# Product experience audit (Persona 07, deliverable A)

Method: the repository at 30 Nov 2026 (after Personas 01–06) built and run locally; 87 full-page captures across four student states (anonymous, freshly onboarded, active after one T1 submission, demo account) × desktop 1280 / tablet 820 / mobile 390, with measured facts (`docs/ux/baseline/facts.json`): horizontal overflow, unnamed controls, images without alt, heading structure, touch targets under 24 px, console errors. Plus a code read of every page. The live deployment runs an earlier build (no Journey, older engine); findings are about the repository, which is what ships next.

Severity: **S1** blocks or misleads the core journey · **S2** confusing or inaccessible · **S3** polish.

## 1. Journey and information architecture

| # | Finding | Sev | Evidence | Fix |
|---|---|---|---|---|
| J1 | **No home / dashboard.** After onboarding a Data Analyst lands on the task list (`/assess`); there is no page that answers "where am I, what's done, what's next". "Journey" (first nav item) is a narrative timeline built for the demo. | S1 | `onboarding-form.tsx` routes to `/assess`; no `/dashboard` route | Add a **Home** dashboard fed by the evidence engine; route onboarding there; first nav item |
| J2 | **Journey shows a hardcoded next step to everyone**: "Next step: defend the retest in a viva … runs when an API key is configured", even to a student with no submission. Contradicts the engine's real next step and exposes backend jargon. | S1 | `fresh-journey-desktop.png` | Remove; show the engine's next action |
| J3 | **Landing page describes the old product**: "A 3-question viva", gap map "Demonstrated / Coverage / Critical". Both were replaced (adaptive viva; readiness states without percentages). | S1 | `anon-home-*.png` | Update copy within the same cards |
| J4 | **Mobile navigation hides half the product**: the nav scrolls horizontally inside the header; at 390 px "Roadmap", "Passport" and "Profile" are off-screen with no affordance. No item shows which page you are on. | S1 | `*-mobile.png`; overflow diagnosis | Wrap the nav onto two rows below `md`; `aria-current="page"` + the existing hover style as the active style |
| J5 | Nav "Market" always opens Data Analyst, even for Backend / AI-ML students. | S3 | `layout.tsx` | Leave (one extra click; reachable from Discover); noted |
| J6 | The Assess page tells Backend / AI-ML students "Graded work samples exist for Data Analyst today": no longer true (code assessments exist). | S2 | `app/assess/page.tsx` | Pathway-aware notice pointing at their assessment |

## 2. Page findings

| Page | Purpose clear? | Next step clear? | Findings | Sev |
|---|---|---|---|---|
| Landing | yes | yes (Start / Try as Priya) | J3; "Start with 3 taste tasks" link 18 px high on mobile | S1 / S2 |
| Onboarding | yes | yes | **Mobile overflow** (fieldsets don't shrink: `min-width: min-content`) | S2 |
| Assess (list) | yes | partly | Code-assessment cards show **raw ids** (`rest_api`, `ml.model_evaluation`); no per-task status beyond "last attempt"; `h1 → h3` skip (cards are `h3` under the page `h1`) | S2 |
| SQL workspace | yes | yes | **Mobile overflow** (grid children don't shrink); editor's internal textarea unnamed for screen readers; "Plain editor" toggle 16 px high | S2 |
| Code workspace | yes | yes | editor unnamed; good "execution not switched on" state | S2 |
| Results | yes | yes | Fine after Persona 06 (levels with caps). "See your gap map" target small on mobile | S3 |
| Gap map | yes | yes (next-step card) | **"L0 / target L2" never explained on the page**; internal rule-version tag (`readiness@1 · evaluation@1`) shown as if meaningful to students; demo account overflows on mobile; many 20 px "Go to the assessment" links | S2 |
| Roadmap | yes | mostly | **"Start here" shows the first three items even when they are done** ("Now" can sit on a completed item); 21 items / 14 weeks is a lot without a single "this week" focus | S2 |
| Viva | yes | yes | **Mobile overflow** (long SQL lines widen the page); pass tag says "→ L3 Defended" but L3 now needs reviewer acceptance; a network error while fetching a question leaves the UI stuck on "Choosing question…" | S2 |
| Passport | yes | yes | Clear after Persona 06; levels not explained in plain language next to claims | S3 |
| Discover | yes | yes | **Mobile overflow** (taste-task grid); `h1 → h3` skip | S2 |
| Market | yes | n/a | 12 interactive elements under 24 px on mobile (count buttons) | S3 |
| Profile | yes | yes | **Mobile overflow** (shared onboarding form) | S2 |
| Journey | partly | **wrong** (J2) | Narrative history is useful as "History", not as the home page | S1 |
| How it works | yes | n/a | Updated by Persona 06 | — |
| Not found / errors | — | — | No `not-found`, `error` or `loading` boundaries: a thrown error shows Next's default page outside the design; slow server pages show nothing | S2 |

## 3. Accessibility (measured)

| Issue | Where | Fix |
|---|---|---|
| Solid tags: white text on teal / orange / stale / amber at 4.0 / 3.6 / 3.1 / 2.1 | everywhere (status tags) | solid tags use the tone's existing `-ink` token (≥ 5.2) |
| Primary button white-on-orange 3.6 | everywhere | **owner decision** (brand colour; see DESIGN_SYSTEM.md) |
| Heading level skips `h1 → h3` | Assess, Discover | card titles become `h2` where they are top-level (same classes, no visual change) |
| Unnamed editor textarea | SQL / code workspaces | pass the editor's accessible label to Monaco (`ariaLabel`) |
| Targets < 24 px on mobile (standalone links and small buttons) | footer link, gap-map actions, demo banner, "Plain editor", landing taste link | minimum 24 px target height on standalone links / small buttons |
| No active-page indication in nav | all | `aria-current` + visible active style |
| Colour-only status | most status tags already carry text; requirement rows carry text labels | keep text with every colour |

No images without alt; one `h1` per page; focus ring visible (global, orange, 3 px); `prefers-reduced-motion` respected.

## 4. Prioritised backlog (implemented unless marked)

1. **S1** Home dashboard from the evidence engine; onboarding → Home; nav "Home" first; Journey kept as history.
2. **S1** Journey: real next action instead of the hardcoded viva notice.
3. **S1** Landing copy matches the current product.
4. **S1** Mobile nav wraps; active page marked.
5. **S2** Mobile overflow fixes (onboarding/profile fieldsets, work grids, viva, discover).
6. **S2** Plain-language level legend on gap map, results and Passport; rule versions moved into a "technical details" disclosure.
7. **S2** Raw ids → canonical labels on assessment cards; pathway-aware Assess notice.
8. **S2** Roadmap "Start here" = next three *open* items.
9. **S2** Viva: correct L3 wording; recover from a failed question request.
10. **S2** `not-found`, `error` and `loading` boundaries in the existing design.
11. **S2** Accessibility: solid-tag contrast, heading levels, editor label, target sizes.
12. **Not done** (owner decision): primary-button contrast; Market nav per pathway (S3).
