# Migrations and recovery

Deliverables 4 and 16.

## Practice

- Migrations are append-only files in `supabase/migrations/NNNN_name.sql`. **Never edit an applied file**; add a new one.
- Every migration is executed by the test suite against a Supabase-shaped Postgres (`tests/db/harness.ts`), in order, from empty. A file that does not apply fails CI-equivalent `pnpm test`.
- New constraints on existing tables are added `NOT VALID`: enforced for new rows immediately, validated later after the data checks below. This means a legacy row can never block a deploy.
- Data transformations, when needed, must be repeatable (idempotent `update … where`) and logged, and must never delete history.

## 0003_backend_foundation

| | |
|---|---|
| **Why** | Clients could forge evidence and rewrite grading (blueprint D1). Grading and evidence were not atomic. Attempts were replayable (D2). There was no durable job, share-revocation, entitlement or erasure infrastructure. |
| **Changes to existing tables** | Drops the client INSERT/UPDATE policies on `profiles`, `submissions`, `evidence`, `viva_sessions`, `roadmaps` and `llm_calls`. Revokes insert, update, delete and truncate from `anon` and `authenticated` on those tables and on the 0001/0002 market tables. Revokes all access on the raw market layers. Adds triggers: evidence append-only; submissions immutable except `meta`. Adds `NOT VALID` FKs (submissions, evidence, viva_sessions and roadmaps → profiles; evidence and viva → submissions) and `NOT VALID` checks (hours, handle format, submission kind). Adds indexes: `evidence(source_submission)`, `viva_sessions(user_id, created_at)` and `viva_sessions(submission_id)`, plus the partial unique `viva_one_open`, which is skipped with a NOTICE if duplicate open vivas exist. |
| **New tables** | `assessment_attempts`, `passport_shares`, `passport_events`, `payment_events`, `payments`, `entitlements`, `jobs`, `erasure_log` (all RLS-enabled; owner-read policies where applicable) |
| **New functions** | `record_submission`, `finish_viva`, `claim_jobs`, `complete_job`, `fail_job`, `erase_user` (execute: service role only) |
| **Existing records** | None modified or deleted (tested: a seeded database including a legacy orphan row migrates with byte-identical rows) |
| **Backfill** | None required. Legacy submissions have no attempt, which is valid (`attempt_id` lives in `meta` for new ones only). |
| **Security implication** | Any client code still writing through the user's anon-key session breaks. That is intentional, and why the deploy order matters. |

### Deploy order

1. Deploy the application code from this change, with `SUPABASE_SERVICE_ROLE_KEY` and `SEED_SECRET` set. It writes through the service role, which works with both the old and the new policies.
2. Apply `0002_market_intelligence.sql` (if not yet applied), then `0003_backend_foundation.sql`.
3. Run the post-migration checks below.
4. Validate the `NOT VALID` constraints once the orphan checks return zero rows.

### Post-migration checks

```sql
-- 1. Policies: no client write policy may remain on user tables (expect 0 rows)
select tablename, policyname, cmd from pg_policies
where schemaname = 'public' and cmd in ('INSERT','UPDATE','DELETE','ALL');

-- 2. Orphans that would block VALIDATE (expect 0 each)
select count(*) from submissions s left join profiles p on p.id = s.user_id where p.id is null;
select count(*) from evidence e left join profiles p on p.id = e.user_id where p.id is null;
select count(*) from evidence e left join submissions s on s.id = e.source_submission where e.source_submission is not null and s.id is null;
select count(*) from viva_sessions v left join submissions s on s.id = v.submission_id where s.id is null;
select count(*) from roadmaps r left join profiles p on p.id = r.user_id where p.id is null;

-- 3. Duplicate open vivas (if the NOTICE fired; resolve by closing the older one through the app's
--    support process, then create the index manually)
select submission_id, count(*) from viva_sessions where result is null group by 1 having count(*) > 1;

-- 4. Validate when 2 is clean (takes a SHARE UPDATE EXCLUSIVE lock; run off-peak)
alter table submissions validate constraint submissions_user_fk;
alter table evidence validate constraint evidence_user_fk;
alter table evidence validate constraint evidence_submission_fk;
alter table viva_sessions validate constraint viva_user_fk;
alter table viva_sessions validate constraint viva_submission_fk;
alter table roadmaps validate constraint roadmaps_user_fk;
alter table profiles validate constraint profiles_hours_chk;
alter table profiles validate constraint profiles_handle_chk;
alter table submissions validate constraint submissions_kind_chk;
```

Orphans are **not** deleted automatically. Investigate each (legacy test data, a deleted auth user) and decide case by case. Erasing a whole account uses `erase_user`.

### 0003 rollback

The schema change is reversible. Rolling back re-opens defect D1, so do it only to restore service, with the old application code.

1. Redeploy the previous application build.
2. Export the new tables if they hold data: `\copy (select * from assessment_attempts) to 'attempts.csv' csv header` (and so on).
3. Run:

```sql
drop trigger if exists evidence_append_only on evidence;
drop trigger if exists submissions_immutable on submissions;
drop function if exists record_submission(uuid, uuid, jsonb, jsonb), finish_viva(uuid, uuid, jsonb, jsonb, jsonb),
  claim_jobs(text[], int, int, text), complete_job(bigint, text), fail_job(bigint, text, text), erase_user(uuid),
  meritly_evidence_append_only(), meritly_submission_immutable();
alter table submissions drop constraint if exists submissions_user_fk, drop constraint if exists submissions_kind_chk;
alter table evidence drop constraint if exists evidence_user_fk, drop constraint if exists evidence_submission_fk;
alter table viva_sessions drop constraint if exists viva_user_fk, drop constraint if exists viva_submission_fk;
alter table roadmaps drop constraint if exists roadmaps_user_fk;
alter table profiles drop constraint if exists profiles_hours_chk, drop constraint if exists profiles_handle_chk;
drop index if exists viva_one_open;
-- New tables: drop only after exporting them.
drop table if exists passport_events, passport_shares, entitlements, payments, payment_events, jobs, erasure_log, assessment_attempts;
grant insert, update, delete on profiles, submissions, evidence, viva_sessions, roadmaps, llm_calls to authenticated;
-- then re-create the 0001 policies from 0001_init.sql (the "own ... insert/update" lines)
```

Graded submissions and evidence created after 0003 are ordinary rows and survive the rollback (their `meta.attempt_id` simply dangles).

## Local store (development)

`.data/db.json` gains new collections on first write. Older files load unchanged (missing collections default to empty). There is no migration step. Back the file up before experiments; it is gitignored.
