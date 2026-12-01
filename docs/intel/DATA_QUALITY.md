# Labour-market data quality report

Generated from `data/intel/postings/postings.jsonl` (latest retrieval 2026-11-29) and 11 run logs in `data/intel/runs/`. Regenerate with `pnpm intel:quality`.

## Data classes

| Class | Postings | Note |
|---|---|---|
| unlicensed_scrape_legacy | 289 | Live source data collected by the 29 Nov 2026 LinkedIn scrape. Real postings, but the licence is not cleared. |

Reference data (ESCO, NCO 2015) is live source data from the providers' official services. O*NET and Adzuna: adzuna, onet not configured (no credentials); no records. Test fixtures live only under `tests/fixtures/intel/` and never enter these files.

## Ingestion

| Metric | Count |
|---|---|
| Source rows read | 328 |
| Re-observations merged (same posting in a later batch) | 39 |
| Unique postings | 289 |
| Valid | 278 |
| Duplicates (kept, excluded from counts) | 11 |
| Rejected | 0 |

Duplicate reasons: near-duplicate text (Jaccard >= 0.85) (11).

## Occupation classification

263 classified, 15 unclassified, 34 in more than one family.

| Family | High confidence | Medium | Low (excluded from aggregates) |
|---|---|---|---|
| data_analyst | 96 | 10 | 0 |
| backend_dev | 44 | 39 | 2 |
| ml_engineer | 56 | 8 | 1 |
| frontend_fullstack | 35 | 11 | 0 |

Unclassified titles: App Dev & Support Engineer I; Associate Technical Lead, Software Development; Associate – Deal Advisory – Deals Tech & Data Solutions (DTDS); Cognitive Engineer; Digital-Staff; Emerging Artisan; Growth and Strategy Analyst; Junior Analyst; Senior Analyst; Software Development Engineer I, FinOps FP&A; Software Engineer; Software Engineer; Specialist Technology - ADL; Specialist, FAO; Women in AI Tech Talent Network: Open.

## Experience

| Class | Postings |
|---|---|
| 0_2 | 69 |
| 2_5 | 87 |
| fresher | 17 |
| internship | 1 |
| senior | 63 |
| unknown | 41 |

Method: none 41, explicit_years 212, title_rule 16, explicit_phrase 8, contract 1. 51 postings carry a note (conflicting year requirements, title hints not used as evidence).

## Skills

| Metric | Count |
|---|---|
| Posting-competency links extracted | 2886 |
| Counted (confidence high or medium) | 2776 |
| Low confidence, kept on the record, not counted | 110 |
| Postings with at least one competency | 278 |

Mention types: unambiguous 4328, context_validated 298, pattern 44.

Ambiguous mentions not mapped: reporting (rejected_context) 12, r (unresolved_ambiguous) 8, excel (rejected_context) 6, rest (rejected_context) 5, json (unresolved_ambiguous) 3, rest (unresolved_ambiguous) 3, classification (unresolved_ambiguous) 2, go (rejected_context) 2, cloud (rejected_context) 1, http (rejected_context) 1, regression (rejected_context) 1, http (unresolved_ambiguous) 1, containers (unresolved_ambiguous) 1.

### Unmapped terms (candidates for the competency model; need review, not auto-added)

analytical (18), ai (11), design (8), jwt (7), oracle (6), api gateway (5), debugging (5), designing (5), engineering (5), gradle (5), grafana (5), rabbitmq (5), agentic ai (4), business analytics (4), context api (4), maven (4), oauth2 (4), product (4), qlikview (4), rds (4), software engineering (4), academic (3), api design (3), at paypal (3), authentication (3), build (3), curiosity (3), cypress (3), data analytics (3), ecs (3)

## Missing fields (valid postings)

| Field | Missing | Share |
|---|---|---|
| description | 0 | 0.0% |
| company | 0 | 0.0% |
| location | 0 | 0.0% |
| city | 9 | 3.2% |
| posted_date | 0 | 0.0% |
| salary | 271 | 97.5% |
| experience_requirement | 41 | 14.7% |

Quality flags: missing_salary 268, city_unresolved 9, salary_unparsed 3.

Reference matches by title: ESCO occupation 111, NCO 2015 occupation 127.

## Runs

| Source | Last successful run |
|---|---|
| esco | 2026-11-30T07:38:00.803Z |
| nco2015 | 2026-11-30T07:26:27.809Z |
| onet | never |
| adzuna | never |
| pipeline | 2026-11-30T08:20:49.384Z |
