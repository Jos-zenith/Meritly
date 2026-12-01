# Passport claims and verification (Persona 06, deliverable F)

Code: `lib/evidence/passport.ts` (`claims@1`), `components/passport-view.tsx`, `app/api/passport/verify/route.ts`.

## 1. What a claim is

A claim = one competency at one level, currently supported by **accepted** evidence under the current rules. Claims are computed on the server per request from the ledger, lifecycle events and rule versions. No client code can create, edit or verify a claim.

| Field | Public | Meaning |
|---|---|---|
| `claim_id` | yes | sha256 of (student, competency, level, sorted supporting evidence ids, evaluation / proficiency / claims versions), 20 hex chars. Changes when the evidence behind it or the rules change, so an old id stops verifying. |
| competency, level, level name and meaning, behaviour at that level | yes | from `proficiency.json` |
| confidence | yes | high / medium / low with reasons |
| verification | yes | `hidden_tests`, `hidden_tests_and_reviewed_viva`, `reviewed_rubric` |
| evidence | yes | per supporting row: assessment title, version, difficulty, method ("Hidden tests on unseen data, graded by code"), date |
| limitations | yes | e.g. "current assessments can evidence at most L1 for this competency"; low confidence reasons; reassessment suggested |
| basis | yes | rule versions |

Never exposed: submissions (SQL, code, written text; the owner sees their own), hidden tests, expected outputs, reference solutions, AI prompts, internal reasons, other students' data, email or account ids.

## 2. Privacy and sharing levels

| Level | Who | What |
|---|---|---|
| Private evidence | the student | everything about their own evidence, including withdrawn rows and reasons, raw answers on artefacts |
| Student-visible | the student | gap map, readiness, claims, history |
| Public Passport | anyone, only when the student turns sharing on (handle URL) or shares a link (token URL, revocable, expiring; Persona 03) | claims, readiness state and explanation, artefact results without answers, the "not verified" section |
| Employer-verifiable claim | anyone holding a claim id for a shared passport | `GET /api/passport/verify?handle=…&claim=…` or `?token=…&claim=…` |

## 3. Verification endpoint

`GET /api/passport/verify?claim=<id>&(handle=<handle>|token=<share token>)`

- Recomputes the student's current claims on the server; answers `200 {status: "valid", holder, claim, note}` only if the id is among them.
- Otherwise `404 {status: "not_verified", meaning}`, identical for an unknown claim, a private passport, a revoked link or withdrawn evidence (no existence leak).
- Rate-limited per IP (60/min); share-link use goes through the existing token checks (revoked, expired, private).
- "Valid" means: the listed evidence is currently accepted under the rule versions shown. It does not verify identity or authorship and is not a hiring guarantee (stated in the response).

## 4. Revocation and supersession

When evidence is revoked, rejected, superseded or its assessment version is marked obsolete:
- it stops supporting any level on the next request; claims built on it disappear (and their ids stop verifying); readiness and gaps recompute;
- the row and its event remain in the ledger; the owner sees it under "Withdrawn evidence" with the reason; the public view shows only current claims;
- reinstating restores the claim with the same claim id (same evidence, same rules) (tested, Scenario J).

## 5. Passport page changes

- Header: target pathway and **readiness state** with counts; the previous "Demonstrated 62 · Coverage x%" headline is gone.
- "Verified claims" with evidence, limitations and claim ids (with a verify link on public passports).
- "Readiness, explained".
- "What this passport does not verify": pending AI-assessed results (not counted), self-reported skills, identity and education, authorship, requirements not yet assessable, employment.
- Owner-only "Withdrawn evidence".
