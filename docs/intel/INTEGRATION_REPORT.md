# Integration and testing report

Deliverable 8 of the labour-market intelligence work, 30 Nov 2026. The data-quality report (Deliverable 7) is `docs/intel/DATA_QUALITY.md`, generated from the processed records.

## What runs today

| Source | Request | Result |
|---|---|---|
| ESCO API | 746 live requests: 11 occupations, 626 skills, 109 searches | **746 succeeded, 0 failed** (run `20261130T072406Z-esco`). A later run, `20261130T073800Z-esco`, was served entirely from cache; its files keep the original fetch times. |
| ESCO API | `selectedVersion` = v1.0.9 / v1.1.2 / v1.2.0 / v1.2.1 / "bogus" | 200, 200, 200, 200, **500** "Invalid ESCO version". The default version is v1.0.9, so the adapter pins v1.2.1. |
| dge.gov.in | NCO 2015 Volume I PDF (plus a HEAD request for each volume) | 200. SHA-256 pinned. 4,059 records parsed. The `www.` host fails TLS; the bare host works. |
| O*NET API | none | **Not called**: no `ONET_API_KEY`. Run logged `skipped_unconfigured`. |
| Adzuna API | none | **Not called**: no credentials. Run logged `skipped_unconfigured`. |
| Hugging Face | none | Evaluated from documentation; not integrated (see SOURCES.md). |

No integration is described as live unless a real request succeeded. The O*NET and Adzuna adapters are verified only against fixtures built from each provider's published OpenAPI spec. Those fixtures are labelled "SCHEMA-DERIVED, NOT A REAL RESPONSE".

## Files

**New**

| Area | Files |
|---|---|
| Engine | `lib/intel/versions.ts`, `store.ts`, `reference.ts`, `quality.ts` |
| Competency model | `lib/intel/competency/{model,matcher,mappings}.ts` |
| Providers | `lib/intel/providers/{http,esco,nco,onet,adzuna}.ts` |
| Pipeline | `lib/intel/pipeline/{types,validate,dedupe,experience,skills,classify,sources,process}.ts` |
| Market | `lib/intel/market/{demand,insights}.ts` |
| Scripts | `scripts/intel/{refresh-esco,ingest-nco,refresh-onet,ingest-adzuna,process,snapshot,propose-mappings,quality,review,export-taxonomy}.ts`, `scripts/intel/nco/dump_words.py` |
| UI | `components/demand-table.tsx` |
| Data | `data/competency/{model,mappings}.json`; `data/intel/{reference,postings,snapshots,runs,quality}/` (about 5 MB, excerpts only) |
| Migration | `supabase/migrations/0002_market_intelligence.sql` |
| Tests | `tests/intel/{providers,pipeline,market}.test.ts`, `tests/fixtures/intel/*` |
| Docs | `docs/intel/{SOURCES,ENGINE,DATA_QUALITY,INTEGRATION_REPORT}.md` |

**Changed**

| File | Change |
|---|---|
| `lib/services/market.ts` | Reads v2 snapshots; every existing export kept; falls back to legacy files |
| `lib/source-text.ts` | Provenance line now includes segment and geography |
| `app/market/[role]/page.tsx` | Rebuilt around demand evidence |
| `app/discover/page.tsx`, `app/(marketing)/page.tsx`, `app/passport/[handle]/page.tsx` | Copy and counts |
| `data/taxonomy/skills.json` | Now generated from the model: 50 skills, new labels |
| `lib/market/normalise.ts`, `lib/market/rule-extract.ts` | Patterns exported; "AIML" added to the ML title rule |
| `scripts/market/run-scraper.ts`, `scripts/market/run-apify.ts` | Disabled unless `MERITLY_ALLOW_LEGACY_SCRAPE=1` |
| `tests/market.test.ts` | Two expectations updated for the "SQL querying" label |
| `package.json` | `intel:*` scripts |
| `.gitignore` | `data/intel/raw/` |
| `docs/blueprint/BLUEPRINT.md` | Planned server-writes migration renumbered to 0003 |

Other modified files in `git status` (README, layout, onboarding, journey and others) predate this work.

## Migrations

`0002_market_intelligence.sql` adds:
- `competencies`, `competency_aliases`;
- `external_concepts`, `concept_mappings`;
- `ingestion_runs`, `raw_postings`, `job_postings`, `posting_skills`;
- `market_snapshots_v2`, with a trigger that blocks UPDATE and DELETE.

Raw postings, normalised postings and run logs are service-role only. Mapping rows need a reviewer unless they are proposals, and `exact` requires `accepted`. **It has not been applied to any database.** The app reads the committed files.

## Tests

| Suite | Result |
|---|---|
| `pnpm test` | **179 passed** across 12 files: 92 existing + 87 new |
| `tests/intel/providers.test.ts` | ESCO normalisation on recorded responses; version pinning and page-index pagination; NCO extraction on real PDF word coordinates (titles, levels, NCO 2004 codes, page references, wrapped and page-break titles, missing-parent flag); O*NET normalisation, header-only key, 422; Adzuna parsing, predicted salary, pagination, credentials never logged, partial result on outage, unconfigured; HTTP retry, no-retry, timeout and invalid-JSON handling |
| `tests/intel/pipeline.test.ts` | Model validation and taxonomy drift; assessment coverage; alias resolution (Postgres/PostgreSQL, JS/JavaScript, ML, NLP, spelling, Node.js); one phrase → three competencies; 8 ambiguous traps not mapped, and mapped with context; section and class detection; supporting text; degree lines; confidence bands; experience classes ("Junior" not evidence, conflicts noted); family classification (generic titles, overlap, unclassified, analyst threshold); ESCO and NCO title matches; validation flags; city and salary normalisation; deduplication (re-observation, near-duplicate, cross-source); byte-identical reprocessing |
| `tests/intel/market.test.ts` | Counts, shares, Wilson intervals, employers, lift, fresher share, freshness, city gating, comparison noise, denominators in insights, confidence reasons, duplicate exclusion; insufficient-data states; identical inputs → identical snapshot and ID; diff in percentage points with significance; incompatible versions refused; write-once store; outage leaves records unchanged; mapping relations never `exact`, reviewed rows preserved, review needs a reviewer; quality-report counts |
| `pnpm typecheck` | clean |
| `pnpm build` | passes |
| `pnpm e2e` | 3 passed (core loop, read-only demo, private passport) |
| Runtime check | `next start`: `/market/data_analyst`, `/market/backend_dev?segment=entry`, `/discover` and `/` returned 200 and rendered snapshot numbers, the insufficient-data state for Backend entry level (n = 18) and proposed reference mappings |
| Reproducibility on real data | rerunning `intel:process` and `intel:snapshot` on unchanged inputs: "0 written, 12 unchanged" |

## Defects found and fixed during validation

These were caught by the diagnostics and the quality report before anything was committed.

| Defect | Found by | Fix |
|---|---|---|
| "R" matched inside "République": the ASCII token boundary treated "é" as a non-letter | Rejected-mention examples | Unicode `\p{L}\p{N}` boundaries |
| "reporting" and "cloud" required context terms, losing about 140 genuine mentions such as "automate reporting processes" and "cloud-native" | Rejected-mention examples | Accept them by default; reject "reporting to", "Spring Cloud" and similar |
| "AIML Engineer" did not match the ML title rule | Unclassified titles | Added `aiml` |
| Unmapped-term detector listed fragments of matched aliases ("cd pipelines", "net core") | Unmapped list | Overlap with match spans |
| A cache-served ESCO rerun overwrote retrieval times with the rerun time | Provenance check | Log the original fetch time |
| Salary missing for 100% of postings: pay lines inside descriptions were ignored | Quality report | `validate@1.1.0` reads description pay lines (7 parsed, 3 flagged unparsed) |
| `OnetClient` threw synchronously instead of rejecting | Test | Made the method async |

Snapshots built earlier in this session under `validate@1.0.0` were deleted before the rebuild. They had never been committed, published or deployed. From now on, snapshots are never deleted. A version change produces new snapshot files beside the old ones, and the service prefers the current versions.

## Known limitations

1. **The only posting data is the legacy LinkedIn scrape** (278 valid postings, one day, licence not cleared). Every number is labelled that way. It must be replaced before commercial use.
2. **Adzuna cannot be used commercially without a written licence.** The trial is for coverage validation only. Its snippets (500 characters) and missing experience field will lower recall and push most postings to `unknown` experience. That has to be measured during the trial.
3. **Small samples.** Backend explicit entry level (18), Frontend explicit entry level (9) and Frontend up-to-2-years (15) are below the 20-posting minimum. No city reaches 20 for any role.
4. **Rules-only extraction.** There is no hand-labelled precision and recall for extractor v2 yet. The previous extractor scored 94% on a 10-JD audit, but that does not carry over: its aliases changed. A labelled sample of about 50 postings is the next measurement.
5. **Mappings are unreviewed.** All 61 are proposals. 19 competencies have no ESCO candidate. O*NET links wait for a key.
6. **NCO 2015.** 3 pages are spot-checked by the agent; none is human-verified. Only the ICT-relevant subset is committed.
7. **Paste-a-JD** still uses the legacy extractor.
8. **Storage.** The file store requires a commit and redeploy to update production. Scheduled ingestion in production needs the Supabase tables and the jobs/cron design from the blueprint.
9. **Taxonomy candidates** from the quality report are not yet in the model: JWT/OAuth2, Maven/Gradle, RabbitMQ, Grafana, Oracle, QlikView, agentic AI and others. They need a review, not auto-adding.

## Credentials still needed

| Variable | For | Where |
|---|---|---|
| `ONET_API_KEY` | O*NET Web Services v2 | https://services.onetcenter.org/developer/signup |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Adzuna API | https://developer.adzuna.com/signup |
| `ADZUNA_USAGE` | `trial_evaluation`, `personal_research` or `licensed`. Only `licensed` data is displayed. | Your agreement with Adzuna |
| `PYTHON` (optional) | Interpreter with PyMuPDF for `intel:nco` (default `python`) | local |

## Deployment requirements

- **Now:** nothing new at runtime. The committed `data/competency` and `data/intel` files ship with the app; pages read them with `fs`.
- **Refresh:** run `pnpm intel:refresh` (and `pnpm intel:reference` monthly, or when ESCO publishes a version) on a machine with the secrets. Review the quality report and commit the outputs.
- **Later, per the blueprint:**
  1. Apply migration 0002 to Supabase.
  2. Move the outputs into the tables.
  3. Run ingestion from Vercel Cron, or a worker, draining a jobs table.
  4. Have services read snapshots from Postgres.
- **Before showing Adzuna-derived numbers:** a signed licence, `ADZUNA_USAGE=licensed`, and "Jobs by Adzuna" attribution on listings.
- **Before showing O*NET content:** the attribution link from the O*NET terms.
