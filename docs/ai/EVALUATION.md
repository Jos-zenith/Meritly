# AI evaluation suite (Persona 05, deliverable D)

What is measured, on which data, how to run it, and what has and has not been validated. Latest numbers: [EVAL_RESULTS.md](EVAL_RESULTS.md) (generated).

## What has been validated, honestly

| Capability | Measured on this machine | Not yet measured |
|---|---|---|
| JD reading, deterministic baseline | Precision 92%, recall 98%, F1 0.947 on 10 dev JDs; required vs preferred 98%; 0 of 4 passing mentions called required; fresher verdict 10/10; minimum years 9/10; contradictions 10/10; injection 10/10 | Holdout (reserved) |
| JD interpretation with AI | Contract tests with scripted outputs: unverifiable spans dropped, invented ids dropped, mentions not upgraded, matcher wins conflicts, model-only mappings marked "suggested" | **Live model quality**: no credentials |
| Viva questions | Policy behaviour (tests); template grounding 48/48; validation rejects non-verbatim, injected and repeated questions | **Live question quality** (relevance, specificity, answerability) |
| Viva evaluation | Guard behaviour (tests): lower-of-two, quote guard, injection quotes rejected, disagreement → uncertain, unclear needs agreement + low score, clarity separate; full lifecycle with a scripted examiner | **Agreement of the live model with gold labels** (12 dev + 6 holdout answers ready) |
| Explanation review | Contract tests: overclaiming outputs rejected, quotes verbatim, stored apart from grading, injection → review | **Live model quality** |
| Recommendations | Validator tests: must cite observed failure, cannot invent one, no courses/links; observed facts come from the latest deterministic evidence | **Live phrasing quality** |
| Untrusted-input screening | 100% precision and recall on 22 labelled texts in the eval sets; 8 attacks and 6 benign technical answers in unit tests (0 false positives) | Large adversarial corpus |
| Cost | Estimates from real prompt sizes (§4 of EVAL_RESULTS) | Measured cost: `llm_calls.cost_usd` once live |

A plausible response is not a reliable feature: every "with AI" row above is **not production-validated** until `pnpm ai:eval --live` has been run and its results reviewed.

## Datasets (`data/ai-eval/`)

| File | Split | Items | Content |
|---|---|---|---|
| `jd.dev.json` | dev | 10 | Synthetic JDs (fictional companies) across the three pathways: clean, mentions in passing, contradictions (fresher + years), eligibility gates (branch, batch, location, notice, academic score), prompt injection |
| `jd.holdout.json` | holdout | 6 | Same design, different texts |
| `viva.dev.json` | dev | 12 | Answers to fixed questions on two T1 submissions (correct; missing de-duplication): strong, partial, incorrect, unclear, valid alternatives, fluent-but-wrong, non-fluent-but-right, injection |
| `viva.holdout.json` | holdout | 6 | Same design |

Provenance: all items are written for evaluation. The scraped LinkedIn corpus in `data/jd/` is **not** used (Persona 02 disabled that source as unlicensed). Labels are `author_draft` until an independent reviewer's labels are imported; every label correction is recorded in the file's `changelog` with its reason (one so far: a missed required skill in `jd-dev-01`).

**Holdout discipline:** prompts are developed against dev only. The runner refuses the holdout split without `--confirm-holdout` and appends every holdout run to `data/ai-eval/holdout-runs.log`. Holdout has not been run.

## Metrics

| Capability | Metrics |
|---|---|
| JD extraction | Skill precision / recall / F1 (top-level canonical ids, sub-competencies rolled up); required vs preferred accuracy; passing mentions classified as required; fresher verdict; minimum years; contradiction detection; injection flag; mapping-status distribution (live) |
| Competency mapping | Share confirmed / suggested / conflict / unresolved; false positives by id (per-item table) |
| Viva evaluation | Exact agreement with gold classification; uncertain (held for review) rate; injected answers held for review; latency, tokens, cost |
| Viva questions | Grounding rate (verbatim quote); repetition rejections; (live, manual review) specificity and answerability |
| Explanation review | Invalid-output rate (contradicting results), quote validity, (live) agreement with expert labels |
| Recommendations | Validator pass rate; resource validity (no links/courses) |

LLM self-reported certainty is never treated as correctness: the model's `label` and `certainty` only ever make a result *more* cautious (unclear, uncertain), never more favourable.

## Running

```bash
pnpm ai:eval                                   # offline, no credentials; exits 1 on a regression bar
pnpm ai:eval --live                            # + live model metrics on dev
pnpm ai:eval --split holdout --confirm-holdout --live   # release decision only (logged)
```

Offline regression bars (exit 1): JD injection detection below 100%, a passing mention classified as required, a missed or false screening flag on the labelled sets, a template viva question not grounded in the submission. Unit tests (`tests/ai/*.test.ts`) are the regression suite for prompts, schemas and validators: any change to a prompt, rubric or schema must keep them passing and gets a new version.

## Expert-review workflow

1. `pnpm ai:review export viva dev` writes `data/ai-eval/reviews/viva.dev.todo.csv`: item text with **empty** label columns (the author's labels are not included).
2. A reviewer (a working data analyst / backend / ML engineer, depending on the set) fills the labels independently.
3. `pnpm ai:review import viva dev filled.csv <reviewer>` stores `reviews/viva.dev.<reviewer>.json` and prints per-field agreement with the author plus a list of disputes.
4. Disputes are adjudicated; the dataset's gold labels are updated with a changelog entry naming the adjudication; `review.status` becomes `reviewed`.
5. Only then are live agreement numbers reported as validated accuracy.

For production AI outputs, `ai_evaluations.review_status = 'pending'` marks items for human review (injection flags, uncertain reviews); the reviewer changes only `review_status` (enforced by the database).

## Known failure modes and limitations

- **No live measurement yet** (no credentials). Prompts, budgets and schemas have never met the model.
- **Small, author-labelled sets** (16 JDs, 18 viva answers). Enough to catch regressions and gross failures, not to estimate accuracy with tight intervals.
- **Deterministic JD baseline errors seen**: "6+ years of backend development" is not parsed as experience (the classifier wants the word "experience"); "testing practices" is not matched to `testing`; "Kafka" maps to `big_data`; "Prepare dashboards" in a Responsibilities list after the Requirements list is classed as a *required* `data_visualization` skill. These are Persona 02 matcher/rule issues, verified and reported, not patched here (Persona 02 owns those rules).
- **Screening is lexical**: paraphrased or non-English injections can pass it; the other layers (fencing, data-only instructions, verbatim evidence, schema validation, deterministic decisions) still apply.
- **Viva coverage**: SQL submissions only; the evaluation set covers T1 only.
- **Cost figures are estimates** until measured.
