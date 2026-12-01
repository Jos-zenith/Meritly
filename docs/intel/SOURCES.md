# Data source audit

Deliverable 1 of the labour-market intelligence work. Checked on 30 Nov 2026.

How each fact was checked:
- **Live**: a real request succeeded from this repository.
- **Spec**: taken from the provider's published machine-readable API description.
- **Docs**: taken from the provider's documentation pages.
- **Not confirmed**: no source states it; it was not guessed.

## Summary

| Source | Role in Meritly | Status | Credential needed |
|---|---|---|---|
| ESCO | Reference occupations and skills (EU) | **Live, ingested** (746 requests, 0 failures) | none |
| NCO 2015 | Indian occupation codes and hierarchy | **Ingested from the official PDF** (no API exists) | none |
| O*NET | Supplementary US occupational detail | **Adapter built; unconfigured** | `ONET_API_KEY` |
| Adzuna | Indian job-posting observations | **Adapter built; unconfigured; commercial use needs a licence** | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `ADZUNA_USAGE` |
| Hugging Face | Optional evaluation datasets | **Evaluated, not integrated** | — |
| LinkedIn (legacy) | The only posting data available today | **Frozen**: the scrapers are disabled; the existing batch is relabelled | — |

## ESCO (European Skills, Competences, Qualifications and Occupations)

- **Base URL (live):** `https://ec.europa.eu/esco/api`. The API reference page itself only shows a local host (`127.0.0.1:8082`); the production URL was confirmed by live calls.
- **Endpoints used (live):**

  | Endpoint | Parameters |
  |---|---|
  | `GET /search` | `text`, `type=occupation\|skill`, `language`, `limit`, `offset`, `selectedVersion` |
  | `GET /resource/occupation` | `uri`, `language`, `selectedVersion` |
  | `GET /resource/skill` | `uri`, `language`, `selectedVersion` |

  Also documented but not used: `/resource/concept`, `/resource/taxonomy`, `/resource/related`, `/suggest2`, `/history`, `/conversion/*`.
- **Fields (live):**
  - Occupations: `uri`, `preferredLabel{lang}`, `alternativeLabel{lang:[]}`, `description{lang:{literal}}`, `code` (version-specific), `_links.broaderIscoGroup[{uri,code,title}]`, `_links.hasEssentialSkill[]`, `_links.hasOptionalSkill[]`. Each skill link carries `skillType`: skill or knowledge.
  - Skills: `_links.hasSkillType`, `_links.broaderSkill`, `_links.hasReuseLevel`.
- **Authentication:** none.
- **Pagination (live):** `offset` is a page index, not a row offset: the `next` link of page 0 with `limit=3` is `offset=1`. `limit` defaults to 20; no maximum is documented (not confirmed).
- **Versions (live):**
  - Without `selectedVersion`, the service answers with **v1.0.9**, not the latest. The data analyst occupation has 28 essential and 17 optional skills in v1.0.9, against 36 and 31 in v1.2.1.
  - Occupation codes change between versions: data analyst is `2511.2` in v1.0.9 and `2511.3` in v1.2.1.
  - An unknown version returns HTTP 500 "Invalid ESCO version".
  - So the adapter **always pins `v1.2.1`**, and Meritly stores URIs (stable) together with codes and the version.
- **Rate limits:** none documented (not confirmed). The adapter waits 300 ms between requests and caches responses for 7 days.
- **Licence:** the ESCO site links to the European Commission legal notice: content is licensed **CC BY 4.0** under the Commission's reuse policy (Decision 2011/833/EU). Credit "ESCO, European Commission" and indicate changes.
- **Coverage gaps:**
  - It is an EU reference taxonomy, not a measure of demand.
  - No ESCO skill matched 19 of Meritly's 50 competencies lexically, including data visualisation, Power BI, React and REST APIs.
  - Its granularity differs from Meritly's assessable competencies (it has no "aggregation grain").
- **Implementation:** `lib/intel/providers/esco.ts`, `scripts/intel/refresh-esco.ts`. Output in `data/intel/reference/esco/v1.2.1/`: 11 occupations, 626 skills, and 109 competency candidate searches.

## NCO 2015 (National Classification of Occupations, India)

- **Source:** DGE, Ministry of Labour & Employment. Landing page: `https://dge.gov.in/nco-2015`. The `www.` host fails its TLS certificate check; the bare host works.
- **Documents (live):** three PDFs.
  - Volume I, Code Structure: 7,115,143 bytes, last modified 10 May 2024, SHA-256 `4543dede…d839`.
  - Volume II-A and Volume II-B: occupation descriptions.
- **API:** **none**. No CSV or Excel version was found. None was invented.
- **What was extracted:** the Volume I concordance table, printed pages 33–238 (PDF pages 45–250). For every code it records the title, level, parent, NCO 2004 equivalents, PDF page and printed page.
- **Method:** controlled ingestion.
  1. Download the PDF and verify its SHA-256. A changed document stops the run.
  2. Dump word coordinates with PyMuPDF.
  3. Rebuild the table columns in `lib/intel/providers/nco.ts`.
  4. Check the structure: unique codes, parents present, level labels consistent.
- **Results:**
  - **4,059 records:** 9 divisions, 40 sub-divisions, 127 groups, 436 families and 3,447 occupations.
  - Extraction confidence: 4,032 high, 24 medium (long titles or a missing level label), 3 low.
  - 131 ICT-relevant records, with all their ancestors, are committed. They come from families 25xx and 35xx, 2120, 2421 and 3314.
- **Review status:**
  - Every record starts as `auto_extracted`.
  - Records on printed pages 47, 71 and 72 were compared row by row with the rendered PDF pages. Every row matched, and those records are `agent_spot_checked`.
  - `human_verified` is reserved for a person, via `pnpm intel:review verify-nco`.
- **ISCO-08 alignment:** documented in the source (Vol I, printed p. 26): "The first four digits of NCO – 2015 will represent the Family (Unit Group in ISCO)". This is the basis for the NCO-family ↔ ISCO-08 links.
- **Licence:** dge.gov.in Terms & Conditions grant no explicit reuse licence. They disclaim accuracy and say the material "cannot be guaranteed [to be an] exact reproduction of officially adopted text". Codes and titles are used as reference identifiers, with attribution. The PDF is not redistributed (it sits in gitignored `data/intel/raw/`).
- **Coverage gaps:**
  - Many ICT occupation codes have no description in Volume I.
  - Entry-level titles exist, such as 2512.0205 "Junior Software Developer" and 2512.0206 "Engineer Trainee – IT Services", but NCO is an occupation list, not a skills list.

## O*NET Web Services

- **Contract (spec):** OpenAPI 3.1, "O*NET Web Services API" version 2.0.0 (`https://services.onetcenter.org/reference/openapi.json`).
  - Server `https://api-v2.onetcenter.org/`.
  - Authentication: the **`X-API-Key` header**, never in the query string. Returns 401 when missing.
- **Endpoints (spec):**
  - `/about/`: `api_version`, `database.name` (the data release), `taxonomy.name`.
  - `/online/search?keyword&start&end`.
  - `/online/occupations/{code}/details/{tasks|skills|knowledge|abilities|work_activities|work_context|technology_skills}`.
- **Fields (spec):**
  - Search: `occupation[{code,title,href,tags}]`.
  - Element lists: `element[{id,name,description,importance?}]`.
  - Tasks: `task[{id,title,importance?,category}]`.
  - Technology: `category[{code,title,example_more[{title,hot_technology?,in_demand?,percentage?}]}]`.
  - Errors: 401, and 422 `{error}`.
- **Pagination (spec):** `start` (1-based) and `end`; a `next` link while more results remain.
- **Rate limits (docs, Terms):** "throttled or suspended" above **5 requests/second or 50,000/day**. Wait at least 200 ms after a 429.
- **Licence and terms (docs):**
  - Free, with "a URL or link to the O*NET Web Services site ... displayed in a prominent place near the use".
  - Users must not "change, alter, or modify the information".
  - Permission is needed for use in a non-freely-available release.
  - The Terms page itself is CC BY 4.0.
- **Coverage:** US occupations only. It never stands in for Indian demand.
- **Status:** `lib/intel/providers/onet.ts` and `scripts/intel/refresh-onet.ts` are tested against schema-derived fixtures. **No live call was made**: no key exists. The run is logged as `skipped_unconfigured`.

## Adzuna

- **Contract (spec):** OpenAPI 3.1 at `https://developer.adzuna.com/swagger/spec/test2.json`, which feeds the interactive docs.
  - `GET https://api.adzuna.com/v1/api/jobs/{country}/search/{page}`, with page ≥ 1.
  - The country enum **includes `in`** (India).
  - Required: `app_id`, `app_key`.
  - Optional: `results_per_page`, `what`, `what_and`, `what_phrase`, `what_or`, `what_exclude`, `title_only`, `where`, `distance`, `location0..7`, `max_days_old`, `category`, `sort_by` (default|hybrid|date|salary|relevance), `sort_dir`, `salary_min`, `salary_max`, `salary_include_unknown`, `full_time`, `part_time`, `contract`, `permanent`, `company`.
  - Other endpoints: `/categories`, `/histogram`, `/top_companies`, `/geodata`, `/history`, `/version`.
- **Fields (spec):**
  - Top level: `count`, `mean`, `results[]`.
  - Per job: `id`, `title`, `description` (**"truncated to 500 characters"**), `created`, `redirect_url`, `adref`, `latitude`, `longitude`, `location{display_name, area[]}`, `category{label,tag}`, `company{display_name}`, `salary_min`, `salary_max`, `salary_is_predicted` ('0'/'1'), `contract_time`, `contract_type`.
  - There is no experience field.
- **Pagination:** a page number in the path. The maximum `results_per_page` is **not confirmed**; the adapter asks for 50.
- **Rate limits:** **not confirmed**. The Terms say limits "are shown in your account". The adapter spaces requests at least 1 s apart and retries 429 and 5xx responses with backoff.
- **Terms (docs, quoted):**
  - Permitted uses are "Personal job search", "Publishing Adzuna ad listings", "Publishing Jobsworth salary estimates" and "Personal and academic research".
  - "Any other use, including commercial analysis, resale of data ... requires our written agreement."
  - Commercial organisations get a 14-day trial "strictly for the purpose of validating the general coverage and quality of the data". The data may not be used "in aggregation (including ... vacancy counts, average salaries etc) to deliver any ongoing work ... without written consent".
  - Displayed adverts need "Adzuna" attribution linked to the local domain.
  - Data must be removed on termination.
- **Consequences in code:**
  - Every Adzuna record carries `adzuna_<usage>`.
  - Displayed snapshots include Adzuna data **only when `ADZUNA_USAGE=licensed`**. Trial or research data is excluded, or marked `internal_only`.
  - Predicted salaries are stored as `kind: "predicted"` and never shown as advertised.
- **Coverage gaps:**
  - Descriptions are snippets, so skill recall will be lower than on full text. Records carry `text_completeness: "snippet"`, and the confidence model caps such evidence.
  - There is no experience field, so most snippets will be `unknown` experience.
  - Coverage of Indian entry-level roles has not been measured. Do that during the trial.
- **Status:** `lib/intel/providers/adzuna.ts` and `scripts/intel/ingest-adzuna.ts` are tested against schema-derived fixtures: pagination, a mid-run outage, and credentials never logged. **No live call was made**: no credentials exist. The run is logged as `skipped_unconfigured`.

## Hugging Face dataset viewer

- **Contract (docs):** `https://datasets-server.huggingface.co`, with `/is-valid`, `/splits`, `/first-rows`, `/rows` (max 100 rows), `/search`, `/filter`, `/parquet`, `/size`, `/statistics`. Authentication is optional (Bearer token for gated datasets). No rate limits are stated.
- **Licence:** the viewer API returns no licence field. Licence and commercial rights must be read from each dataset card, and checked per dataset and version.
- **Decision:** **not integrated.** Neither of the two things it could add is needed yet:
  1. A labelled benchmark for skill extraction. Our failure modes (ambiguous aliases, Indian titles) are better measured on a hand-labelled sample of our own postings, which carries no licence risk.
  2. Job-posting corpora. Most public ones are scraped from job boards, the same licence problem as our legacy data.
- Revisit when an LLM extractor is added and needs a held-out evaluation set with a clear commercial licence.

## LinkedIn (legacy, frozen)

- **Batch:** two scrape rounds on 29 Nov 2026, 328 rows in total. They become 289 unique postings, 278 of them valid.
- **Licence:** LinkedIn's user agreement prohibits scraping.
  - Records are tagged `unlicensed_scrape_legacy`.
  - Every market page says "Legacy scrape: licence not cleared".
  - `pnpm scrape` and `pnpm scrape:apify` now refuse to run unless `MERITLY_ALLOW_LEGACY_SCRAPE=1` is set.
- **Kept because:** it is the only posting data available, and the existing product numbers must stay explainable. Replace it with a licensed source (Adzuna under agreement, employer partnerships, or student-pasted JDs with consent), then drop it from displayed snapshots by removing `unlicensed_scrape_legacy` from `DISPLAYABLE_LICENCES`.
