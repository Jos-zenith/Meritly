# Protected design system inventory (Persona 07, deliverable B)

This is the **design contract**. Recorded from `app/globals.css`, `components/ui/kit.tsx`, `app/layout.tsx` and baseline screenshots on 30 Nov 2026 before any Persona 07 change. Nothing here may change without an explicit decision by the product owner. `tests/ux/design-freeze.test.ts` fails if the palette, fonts or core component classes change.

Visual regression references: `docs/ux/baseline/*.png` (87 full-page captures: 4 student states × pages × desktop 1280 / tablet 820 / mobile 390) with measured facts in `docs/ux/baseline/facts.json`. Re-capture with `UX_LABEL=after pnpm ux:capture`.

The live deployment (meritly-two.vercel.app) runs an earlier build: same title, brand, hero and nav structure (without "Journey"). Its CSS could not be read through the fetch tool, so this inventory is taken from the repository, which is the newer source.

## Palette (`@theme` in globals.css), frozen

| Token | Hex | Role | Contrast on white / peach |
|---|---|---|---|
| `peach` | #fdeee9 | page canvas | — |
| `peach-deep` | #f9ddd3 | inset surfaces, bars | — |
| `ink` | #141414 | primary text, ink cards | 18.4 / 16.3 |
| `ink-soft` | #4a3f3b | secondary text | 10.2 / 9.0 |
| `line` | #ebc9bd | dividers, soft borders | — |
| `orange` | #ec5323 | brand accent, primary button, logo dot | 3.6 / 3.2 (large text / non-text only) |
| `orange-ink` | #c63c10 | orange text, button hover | 5.2 / 4.6 |
| `amber` | #f4a41c | accent borders / shadows | 2.1 (never text) |
| `amber-ink` | #9a5b00 | amber text | 5.4 / 4.8 |
| `teal` | #078f7c | accent borders / shadows | 4.0 |
| `teal-ink` | #05705f | teal text | 6.0 / 5.3 |
| `purple` | #8e2493 | AI-labelled surfaces | 7.4 |
| `purple-ink` | #7a1d7f | purple text | 9.1 / 8.1 |
| `stale` | #9c8f8a | stale/inactive borders | 3.1 (never body text) |
| tone-stale text | #6b605c | stale text | 6.1 |
| white | #ffffff | card surfaces | — |

## Typography, frozen

| Role | Font | Weight | Size |
|---|---|---|---|
| Display (`.display`, h1/h2/card titles) | Bricolage Grotesque (self-hosted) | 800 (700 available) | h1 `clamp(2.4rem, 6vw, 4.6rem)`, section h2 `clamp(1.7rem, 3.2vw, 2.5rem)`, card title `clamp(1.6rem, 2.6vw, 2.35rem)`; letter-spacing −0.025em; line-height 0.98 |
| Body | IBM Plex Sans | 400 / 500 / 600 | base 16px; lead `text-lg`; small `text-sm`/`text-xs` |
| Mono (code, ids, numbers) | IBM Plex Mono | 400 / 500 | `text-xs`–`text-sm` |
| Eyebrow (`.eyebrow`) | Plex Sans | 600 | 0.72rem, tracking 0.14em, uppercase, ink-soft |
| Buttons | Plex Sans | 600 | uppercase, tracking 0.08em |

## Shape, border, elevation, frozen

| Element | Rule |
|---|---|
| Pill card (`.pill-card`) | white, 1.5px border in tone colour, radius 88px (lg) / 64px (md) / 44px (sm), **solid offset shadow** 11×13px (sm 7×9) in tone colour; hover lifts to 14×16 (links only), active presses to 5×6 |
| Tags (`.tag`) | radius 999px, 1px border = tone mixed 55% with white, tone text, 0.82rem; `.solid` = filled |
| Buttons | radius full; primary = orange fill + white; ink = ink fill; outline = 1.5px orange border + orange-ink text; ghost = text; sizes sm/md/lg |
| Inputs | `.pill-input` (orange outline, full radius), `.soft-input` (line border, 22px radius, orange focus border) |
| Surfaces inside cards | white, radius 18–48px (`rounded-[24px]` … `[48px]`), no shadow |
| Tables (`.data-table`) | uppercase 0.72rem headers, line-coloured rules, no zebra |
| Focus | 3px solid orange outline, 3px offset, 12px radius (global `:focus-visible`) |
| Skeleton | peach-tone shimmer, disabled under reduced motion |

Icons: none beyond text glyphs (✓ ◐ →) and the orange logo dot. No gradients except the skeleton shimmer, no glass, no imagery.

## Layout and responsive rules

- Container `max-w-6xl`, gutters `px-5` (mobile) / `px-8` (md+); header `pt-6`; main `pt-12` / `md:pt-16`, `pb-24`.
- Tailwind default breakpoints: `sm` 640, `md` 768, `lg` 1024. Two-column work layouts split at `lg`; card grids stagger (`StaggerGrid`) at `md` and stack below.
- Section rhythm: `Section` = `mb-16`, title block `mb-6`; `PageHeader` `mb-10` / `md:mb-14`.
- Tone semantics: teal = demonstrated / deterministic, orange = gap / action, amber = in progress / partial / learning, purple = AI-assessed / viva, ink = neutral, stale = not yet assessable / inactive.

## Components (kit.tsx)

`PillCard`, `CardTitle`, `Tag`, `TagRow`, `Button`, `ButtonLink`, `PageHeader`, `FilterBar`, `StaggerGrid`, `Notice`, `AiLabel`, `DetLabel`, `Skeleton`, `Section`. New presentation components must be built from these and the tokens above; no second design system.

## Known contrast issues inside the frozen palette

| Issue | Ratio | Decision |
|---|---|---|
| White text on solid tags of teal / orange / stale / amber | 4.0 / 3.6 / 3.1 / 2.1 (small text needs 4.5) | **Corrected** (defect): solid tags now fill with the tone's existing `-ink` token (6.0 / 5.2 / 6.1 / 5.4). No new colour. |
| White uppercase 14px text on the orange primary button | 3.6 | **Not changed: needs an owner decision.** It is the brand's main colour. Options: keep (as-is); use the existing `orange-ink` (5.2) for the button fill; or enlarge button text to ≥ 18.7px bold. |
| Orange placeholder text in `.pill-input` | < 3 | Not changed (placeholder; the field also has a label). |
