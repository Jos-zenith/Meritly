# Model registry, prompt registry, setup and deployment (Persona 05, deliverable F)

Source of truth: [`lib/ai/registry.ts`](../../lib/ai/registry.ts). This page explains it; if they disagree, the code wins and this page is out of date.

## Models

| Model id | Tier | Used for | List price (USD / 1M tokens, in / out) |
|---|---|---|---|
| `claude-haiku-5-5` | FAST (default) | JD interpretation and extraction, roadmap / taste / project phrasing | 0.10 / 0.50 (prompts ≤ 100K tokens) |
| `claude-sonnet-5-5` | JUDGE (default) | Viva questions and evaluation, explanation review, T3 and audit rubrics | 2 / 10 |
| `claude-opus-5-5` | reference only | Not used by default; candidate for assisting expert labelling offline | 4 / 20 |

Tiers are overridable with `LLM_FAST_MODEL` / `LLM_JUDGE_MODEL`. Request settings per family live in the Anthropic adapter (`lib/ai/provider.ts`): Haiku 5.5 thinking disabled + effort low; Sonnet 5.5 `between_tools` thinking + effort medium. Changing a tier's model changes what stored scores mean: treat it like a prompt version change (re-run the evaluation, note it in the registry changelog).

Cost per call is computed from these prices and the provider's reported usage and stored in `llm_calls.cost_usd`; a model without a registered price stores `null` (never a guess).

## Prompts

| Version | Status | Feature | Call type(s) | Output schema | Rubric |
|---|---|---|---|---|---|
| `viva-question@2` | active | Adaptive viva: question | `viva_question` | `VivaQuestion@2` | — |
| `viva-evaluate@2` | active | Adaptive viva: answer evaluation | `viva_score` | `VivaEvaluation@2` | `viva-rubric@2` |
| `explain-eval@1` | active | Review of a student's explanation of graded work | `explanation_eval` | `ExplanationEval@1` | `explain-rubric@1` |
| `jd-interpret@1` | active | JD interpretation v2 | `jd_interpretation` | `JdInterpretation@1` | — |
| `phrasing@2` | active | Roadmap phrasing with observed evidence | `roadmap_phrasing` | `RoadmapOut@2` | — |
| `extract-jd@1` | active | Legacy paste-a-JD extraction | `jd_extraction` | `JdExtraction@1` | — |
| `rubric@1` | active | T3 note and audit explanations | `rubric_t3`, `audit_explanation` | `JudgeOut@1` | T3_CRITERIA@1, audit criteria@1 |
| `phrasing@1` | partly retired | Taste recommendation and project brief (roadmap moved to `phrasing@2`) | `taste_recommendation`, `project_brief` | `TasteOut@1`, `ProjectOut@1` | — |
| `viva@1` | retired | Historical 3-question vivas (still rendered) | — | text + `ScoreOut@1` | viva-rubric@1 |

**Changing a prompt:** never edit text, schema or rubric under an existing version. Create the next version, add a registry entry with a changelog line, run `pnpm ai:eval` (offline) and `pnpm ai:eval --live` (dev split) and compare with the previous results, then switch the feature's version constant. Stored outputs keep their old version string.

## Output-token budgets (per call)

| Call type | Budget | Call type | Budget |
|---|---|---|---|
| `viva_question` | 400 | `viva_score` | 900 |
| `explanation_eval` | 900 | `jd_interpretation` | 2500 |
| `jd_extraction` | 1500 | `roadmap_phrasing` | 2000 |
| `rubric_t3`, `audit_explanation` | 600 | `taste_recommendation` / `project_brief` | 300 / 600 |

A response cut off at the budget is classed `truncated` and retried once with a request to be concise.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Enables AI. Without it every AI feature uses its deterministic fallback and says so. Server-side only. |
| `LLM_FAST_MODEL` | `claude-haiku-5-5` | FAST tier model |
| `LLM_JUDGE_MODEL` | `claude-sonnet-5-5` | JUDGE tier model |
| `LLM_SESSION_LIMIT_PER_HOUR` | 30 | Non-cached AI calls per user per hour |
| `LLM_STORE_DIR` | `.data` | File store for scripts (cache + call log) |

A full viva uses 12–18 calls (question + two independent evaluations per turn). At the default limit of 30 a student can complete about two vivas per hour, plus a few explanation reviews.

## Setup

1. Set `ANTHROPIC_API_KEY` in the server environment (never `NEXT_PUBLIC_`).
2. Apply migration `0005_ai_layer.sql` **before** deploying this code. It is additive, so the old code keeps working; without it, the new call-log columns are rejected and calls are not counted for rate limiting.
3. `pnpm ai:check` (one live, uncached JD extraction) to prove the key works end to end.
4. `pnpm ai:eval --live` on the dev split; review the agreement numbers before enabling for students.
5. `pnpm build && pnpm assess:bundle-check`: also asserts that system prompts and the API key name are absent from client bundles.

## Commands

| Command | What it does |
|---|---|
| `pnpm ai:eval` | Offline evaluation (no credentials needed) → `docs/ai/EVAL_RESULTS.md`; exits 1 on a regression |
| `pnpm ai:eval --live` | Adds live model metrics on the dev split |
| `pnpm ai:eval --split holdout --confirm-holdout [--live]` | Release decision only; logged in `data/ai-eval/holdout-runs.log` |
| `pnpm ai:review export <jd\|viva> <dev\|holdout>` / `import … <file.csv> <reviewer>` | Expert-review workflow ([EVALUATION.md](EVALUATION.md)) |
| `pnpm ai:check` | One live call (existing) |
| `pnpm llm:stats` | Cost/latency stats from the call log (existing) |

## Deployment requirements

- Node runtime for AI routes (`runtime = "nodejs"`, `maxDuration = 60`). A viva answer runs two evaluations in parallel (~one JUDGE call's latency); a JD interpretation is one FAST call.
- Pin `@anthropic-ai/sdk` (currently declared `"latest"`, resolved to 1.14.0 in the lockfile) the next time dependencies are updated, so an install cannot change model-call behaviour silently.
- Keep AI off for students until the live evaluation has been reviewed; the product is fully usable without it.
