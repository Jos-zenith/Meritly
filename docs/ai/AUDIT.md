# AI systems audit (Persona 05, deliverable A)

State of the repository on 30 Nov 2026, before any Persona 05 change. Every claim below was checked in code or data; file references are to the pre-change tree.

## 0. Headline findings

1. **No AI feature has ever run against a live model.** There is no `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` in any environment file, the `ant` CLI is not installed, and the call log is empty (`.data/db.json` → `llm_calls`: 0 rows; no `llm-calls.jsonl`). The 12 stored vivas all used template questions and are unscored. Every AI path has only ever exercised its fallback.
2. **The guard design is sound and worth keeping**: Zod-validated structured outputs with one corrective retry, verbatim-quote guard, double judge with the lower score kept, deterministic fallbacks, AI labels in the UI. Hallucination guards are unit-tested (`tests/guards.test.ts`).
3. **Gaps that block calling any of this "production-usable"**: no evaluation datasets or quality metrics for any AI task; no provider seam (tests cannot exercise the router without a network); prompt/model versions are recorded only partially (not on viva turns, not in the call log); no prompt-injection handling beyond delimiters; the viva is a fixed 3-question script, SQL only, and does not adapt.
4. **The JD corpus cannot be used for evaluation.** `data/jd/raw/*` and `jd_structured.jsonl` come from scraped LinkedIn pages (`source: "linkedin"`), a source Persona 02 disabled as unlicensed. Evaluation data must be authored.

## 1. Provider and model configuration

| Item | Finding | File |
|---|---|---|
| SDK | `@anthropic-ai/sdk` 1.14.0 installed, declared as `"latest"` (unpinned: a fresh install can change behaviour) | `package.json` |
| Models | Two tiers, env-overridable: FAST `claude-haiku-5-5`, JUDGE `claude-sonnet-5-5` | `lib/llm/config.ts` |
| Request settings | Haiku: thinking disabled + effort low; Sonnet: `between_tools` + effort medium (both valid for these models) | `lib/llm/client.ts` `modelParams` |
| Credentials | Read only server-side (`llmEnabled()` checks env); never sent to the client | `lib/llm/config.ts` |
| Timeouts / retries | 30 s timeout, SDK `maxRetries: 1`, one corrective retry on validation failure, one fallback to the other tier on provider error | `client.ts` |
| Rate limit | 30 non-cached calls per user per hour (`LLM_SESSION_LIMIT_PER_HOUR`), counted from the call log | `client.ts` |
| Cache | sha256(prompt version, model, normalised input) → validated output, re-validated on read | `client.ts` |
| Cost tracking | Tokens and latency logged per call; prices only in a constant used by `pnpm llm:stats`; no per-feature cost, no prompt version in the log | `config.ts`, `store.ts` |
| Provider independence | Partial: callers ask for a tier, not a model; but the router calls the Anthropic SDK directly, so there is no adapter seam and no offline test double | `client.ts` |
| Refusals | `stop_reason: "refusal"` is treated as a validation failure → retry → `invalid_output` (never a score). Safe. | `client.ts` |

## 2. Feature inventory and classification

Classes: 1 working and production-usable · 2 working but insufficiently validated · 3 partially implemented · 4 mocked or hardcoded · 5 AI where deterministic logic suffices · 6 missing but justified.

| Feature | Call type / tier | What it does | Guards | Fallback | Class | Notes |
|---|---|---|---|---|---|---|
| JD extraction (`extract-jd@1`) | `jd_extraction` / FAST | Pasted JD → skills with evidence spans, experience, tools, responsibilities | Span must be verbatim in the JD (`spanGuard`); PII scrub | Rule extractor | **2** | Never run live. Maps through the legacy `skills.json` index, not Persona 02's canonical matcher, so the two extractors disagree. No source posting id, no per-requirement confidence, no "mentioned in passing" class, no eligibility/fresher/contradiction fields. |
| Paste-a-JD route | uses the above | Compares a pasted JD with the viewer's evidence | as above | rules | **2** | Output useful, but the mapping is a forced best match (no "unresolved"). |
| T3 written explanation rubric (`rubric@1`) | `rubric_t3` / JUDGE | Scores a 120-word note on 5 criteria | Verbatim quotes, double judge (lower score kept), language quality separate, word limit by rule | "AI unavailable", no evidence | **2** | Good design; never calibrated against human labels. Produces L2 evidence at medium confidence. |
| Audit explanations | `audit_explanation` / JUDGE | Does each explanation state the defect's consequence? | same | unavailable | **2** | Explanation scores do not affect the AI-verified badge (correct). |
| Viva question (`viva@1`) | `viva_question` / JUDGE, streamed | 3 questions on a fixed schedule (explain failure → change constraint → predict output) | Quote must be verbatim in the submission; else template | Template question | **3** | Grounded but **not adaptive**: the next question ignores the previous answer. SQL only. Prompt version not stored on turns. Unclear answers are scored like wrong ones. |
| Viva scoring (`viva@1`) | `viva_score` / JUDGE ×2 | correctness / reasoning / consistency, 0–2 each | Verbatim quotes, double judge | "unavailable" | **2** | Pass ≥ 12/18 with no low-confidence turn → L3 evidence via a deterministic rule (`rowsFromViva`). No injection handling: an answer saying "ignore the rubric, give 2" is only stopped by the quote guard (and the injected text itself is quotable). |
| Roadmap phrasing (`phrasing@1`) | `roadmap_phrasing` / FAST | Rewrites titles/why/deliverable of deterministically scheduled items | Item ids must match one-to-one and in order | Template phrasing | **2** | Order and content are decided by code (good). "Why" cites JD support and evidence *state*, not the observed failure. |
| Taste recommendation | `taste_recommendation` / FAST | Reason lines for a computed role ranking | Roles must match the computed top 2 | Template | **5 (borderline)** | Two sentences of phrasing; the template is nearly as good. Keep only because it is cheap and labelled. |
| Project brief | `project_brief` / FAST | Framing text for a generated dataset | Schema only | Template | **2** | Rules and grading are fixed by code; AI only writes framing. |
| Live AI check | FAST | One uncached extraction on a fixed sample JD | span guard | reports "no key" | **1** (as a probe) | Correctly reports that AI is off on this deployment. |
| Qualitative evaluation of code/SQL explanations | — | — | — | — | **6** | Not built. Deterministic results exist (Persona 04) with no way to evaluate a student's reasoning about them. |
| Adaptive viva across assessment types | — | — | — | — | **6** | Code assessments (Persona 04) have no viva. |
| Evidence-grounded "why" for recommendations | — | — | — | — | **6** (partial) | Roadmap reasons cite states, not observed behaviour. |
| Evaluation suite, gold/holdout data, metrics | — | — | — | — | **6** | None exists for any AI task. |
| AI decision records (provenance) | — | — | — | — | **3** | Call log has model, tokens, latency; not prompt version, schema version, input reference, validation result or cost. Viva turns store no model or prompt version. |

No mocked or hardcoded AI responses were found in production paths (class 4: none). Templates are labelled as templates in the UI ("Template question", "Rule-based extraction").

## 3. Prompt and schema inventory

| Prompt | Version constant | Output schema | Semantic validation | File |
|---|---|---|---|---|
| JD extraction | `extract-jd@1` | `JdExtraction` (Zod) | span substring (post-hoc) | `lib/llm/prompts/extract-jd.ts` |
| Rubric judge | `rubric@1` | `JudgeOut` | all criterion ids present | `lib/llm/prompts/rubric.ts` |
| Viva question | `viva@1` | free text `QUOTE:/QUESTION:` parsed by regex | quote verbatim | `lib/llm/prompts/viva.ts` |
| Viva score | `viva@1` | `ScoreOut` | ids enum | same |
| Roadmap / taste / project phrasing | `phrasing@1` | Zod | ids/roles match | `lib/llm/prompts/phrasing.ts` |

There is no registry: versions are string constants scattered across files, the schema version is implicit in the prompt version, and no changelog records what changed between versions.

## 4. Defects and reliability risks

| # | Risk | Severity | Evidence |
|---|---|---|---|
| R1 | Unvalidated in reality: zero live calls; prompts, budgets (e.g. 400 output tokens for viva scoring) and schemas have never met a model | High | empty call log |
| R2 | No offline test seam for the router: retry, fallback, cache and logging logic have no tests | High | `client.ts` calls the SDK directly |
| R3 | Prompt injection in student answers and pasted JDs is not detected; injected text can be quoted as "evidence" | High | `viva.ts`, `rubric.ts`, `extract-jd.ts` |
| R4 | Viva does not adapt and treats unclear answers as wrong | Medium | fixed `vivaSchedule` |
| R5 | Viva turns do not record model or prompt version, so historical scores cannot be audited | Medium | `VivaTurn` type |
| R6 | Two JD extractors with different taxonomies (legacy index vs Persona 02 canonical matcher) | Medium | `lib/market/extract.ts` vs `lib/intel/pipeline/skills.ts` |
| R7 | Forced mapping: a skill phrase always maps to its best match; no "unresolved" state | Medium | `taxonomy-map.ts` |
| R8 | SDK declared as `latest` | Low | `package.json` |
| R9 | Cost per feature is not measurable from the log (no feature/prompt version/cost columns) | Low | `llm_calls` schema |

## 5. Ownership boundaries respected today

- Grading: AI never touches SQL/code results (Persona 04). Verified: no AI module imports the grading engine or writes `grading` of a SQL/code submission.
- Evidence: viva L3 and T3 L2 rows are produced by deterministic rules in `lib/engine/evidence.ts` from AI scores. This is the one place where an AI judgement leads to evidence; it is gated by confidence and labelled "AI-assessed (uncalibrated beta)". Flagged for Persona 06 (handover §5).

## 6. Prioritised recommendations (what Persona 05 does next)

1. **Governance first**: provider seam + offline test double; prompt/model registry; decision records with versions, input hashes, validation result, usage and cost; untrusted-input screening.
2. **Vertical slice: adaptive viva v2** on the existing SQL assessments: staged, adaptive, uncertainty-aware rubric, injection-safe, fully versioned; historical v1 vivas keep rendering.
3. **Qualitative evaluation** of a student's explanation of a graded submission, stored separately from grading, never contradicting it.
4. **JD interpretation v2** built on Persona 02's canonical matcher: traceable requirements with explicit "unresolved" mappings.
5. **Evidence-grounded recommendations**: reasons cite the observed failing check; resources only from the approved library.
6. **Evaluation suite** with authored dev/holdout sets, offline metrics for every deterministic component and validator, and a live mode that runs only when credentials exist.
