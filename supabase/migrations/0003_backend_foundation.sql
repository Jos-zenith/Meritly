-- 0003 Backend foundation (Persona 03). Docs: docs/backend/MIGRATIONS.md.
--
-- Why: the 0001 policies let any signed-in browser (anonymous sessions included) INSERT its own
-- evidence and UPDATE its own submissions and viva turns through PostgREST, i.e. forge
-- "verified" passport entries (blueprint defect D1). Grading and evidence were also written in
-- separate requests (no atomicity), attempts were replayable (D2), and there was no durable
-- job, share-revocation, entitlement or erasure infrastructure.
--
-- What:   1. every user-owned table becomes READ-ONLY to clients; all writes go through the
--            server with the service role, bound to the verified session user
--         2. evidence is append-only in the database; submissions' graded fields are immutable
--         3. assessment_attempts: server-issued, single-use, status-modelled attempts
--         4. record_submission(): submission + evidence + attempt transition in ONE transaction
--         5. passport_shares / passport_events: revocable, expiring share tokens with an audit trail
--         6. entitlements / payments / payment_events: webhook-verified, idempotent billing records
--         7. jobs + claim_jobs/complete_job/fail_job: durable background work with leases and dead-letter
--         8. erase_user(): account erasure (DPDP) that is the ONLY path allowed to delete evidence
--         9. FKs, checks and indexes, added NOT VALID / guarded so legacy rows never block the deploy
-- Existing rows: none modified or deleted. New FK/CHECK constraints are NOT VALID (enforced for new
-- rows only); validate them after running the orphan checks in MIGRATIONS.md.
-- Deploy order: ship the code that writes through the service role FIRST, then apply this file.
-- Rollback: see MIGRATIONS.md ("0003 rollback"); it restores the 0001 policies and drops only the
-- objects created here (new tables are empty or append-only and can be exported first).

-- ------------------------------------------------------------------ 1. client writes removed
drop policy if exists "own profile insert" on profiles;
drop policy if exists "own profile update" on profiles;
drop policy if exists "own submissions insert" on submissions;
drop policy if exists "own submissions update" on submissions;
drop policy if exists "own evidence insert" on evidence;
drop policy if exists "own viva insert" on viva_sessions;
drop policy if exists "own viva update" on viva_sessions;
drop policy if exists "own roadmaps insert" on roadmaps;
drop policy if exists "own llm calls insert" on llm_calls;

-- Defence in depth: even a future permissive policy cannot re-open client writes.
revoke insert, update, delete, truncate on profiles, submissions, evidence, viva_sessions, roadmaps, llm_calls, llm_cache, jds, market_snapshots, tasks from anon, authenticated;
-- 0002 market tables: public tables stay read-only; raw and normalised layers and run logs are not
-- client-visible at all (0002 relied on "RLS with no policy" alone, which returns empty rows).
revoke insert, update, delete, truncate on competencies, competency_aliases, external_concepts, concept_mappings, market_snapshots_v2 from anon, authenticated;
revoke all on raw_postings, job_postings, posting_skills, ingestion_runs from anon, authenticated;

-- ------------------------------------------------------------------ 2. immutability
create or replace function meritly_evidence_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('meritly.erasure', true) = 'on' then
    return old;
  end if;
  raise exception 'evidence is append-only (% blocked)', tg_op using errcode = 'P0001';
end $$;
drop trigger if exists evidence_append_only on evidence;
create trigger evidence_append_only before update or delete on evidence
  for each row execute function meritly_evidence_append_only();

-- A graded submission's answer and grading are facts; only meta may change.
create or replace function meritly_submission_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('meritly.erasure', true) = 'on' then return old; end if;
    raise exception 'submissions cannot be deleted' using errcode = 'P0001';
  end if;
  if new.user_id is distinct from old.user_id or new.task_id is distinct from old.task_id or new.answer is distinct from old.answer
     or new.variant_seed is distinct from old.variant_seed or new.kind is distinct from old.kind or new.created_at is distinct from old.created_at
     or (old.grading is not null and new.grading is distinct from old.grading) then
    raise exception 'submission % is immutable except meta', old.id using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists submissions_immutable on submissions;
create trigger submissions_immutable before update or delete on submissions
  for each row execute function meritly_submission_immutable();

-- ------------------------------------------------------------------ 3. integrity on existing tables (NOT VALID)
do $$ begin
  alter table submissions add constraint submissions_user_fk foreign key (user_id) references profiles(id) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table evidence add constraint evidence_user_fk foreign key (user_id) references profiles(id) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table evidence add constraint evidence_submission_fk foreign key (source_submission) references submissions(id) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table viva_sessions add constraint viva_user_fk foreign key (user_id) references profiles(id) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table viva_sessions add constraint viva_submission_fk foreign key (submission_id) references submissions(id) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table roadmaps add constraint roadmaps_user_fk foreign key (user_id) references profiles(id) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table profiles add constraint profiles_hours_chk check (hours_per_week between 1 and 80) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table profiles add constraint profiles_handle_chk check (handle ~ '^[a-z0-9-]{3,40}$') not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table submissions add constraint submissions_kind_chk check (kind in ('sql','writing','audit','taste','project')) not valid;
exception when duplicate_object then null; end $$;

create index if not exists evidence_source_submission on evidence(source_submission);
create index if not exists viva_sessions_user on viva_sessions(user_id, created_at desc);
create index if not exists viva_sessions_submission on viva_sessions(submission_id);

-- One open viva per submission (prevents a double-click starting two). Skipped, with a notice,
-- if legacy duplicates exist; see MIGRATIONS.md for the check query.
do $$ begin
  if exists (select submission_id from viva_sessions where result is null group by submission_id having count(*) > 1) then
    raise notice 'viva_one_open not created: duplicate open vivas exist';
  else
    create unique index if not exists viva_one_open on viva_sessions(submission_id) where result is null;
  end if;
end $$;

-- ------------------------------------------------------------------ 4. assessment attempts
create table if not exists assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  task_id text not null,
  kind text not null check (kind in ('sql','project')),
  project_id uuid references submissions(id),
  variant_seed int not null,
  -- sha256 over the hidden seeds (derived from a server secret + attempt id); proves later which
  -- datasets were used without revealing them
  hidden_seed_commitment text not null,
  status text not null default 'issued' check (status in ('issued','grading','graded','grading_failed','expired')),
  answer text check (answer is null or char_length(answer) <= 20000),
  answer_sha256 text,
  submission_id uuid unique references submissions(id),
  grader_version text,
  grading_runs int not null default 0 check (grading_runs >= 0),
  last_error text,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  submitted_at timestamptz,
  graded_at timestamptz,
  updated_at timestamptz not null default now(),
  check (expires_at > issued_at),
  check (status <> 'graded' or (submission_id is not null and graded_at is not null)),
  check (status not in ('grading','graded','grading_failed') or (answer is not null and submitted_at is not null)),
  check (kind <> 'project' or project_id is not null)
);
create index if not exists attempts_user on assessment_attempts(user_id, issued_at desc);
create index if not exists attempts_retry on assessment_attempts(status, updated_at) where status in ('grading','grading_failed');

-- ------------------------------------------------------------------ 5. atomic grading
-- Inserts the submission and its evidence and (if given) moves the attempt to 'graded', all in
-- one transaction. Idempotent: an already graded attempt returns its existing submission id.
-- Called only by the server (service role); the owner is passed explicitly and checked.
create or replace function record_submission(p_owner uuid, p_attempt uuid, p_submission jsonb, p_evidence jsonb default '[]'::jsonb)
returns uuid language plpgsql set search_path = public as $$
declare
  a assessment_attempts%rowtype;
  sid uuid;
begin
  if p_attempt is not null then
    select * into a from assessment_attempts where id = p_attempt for update;
    if not found or a.user_id <> p_owner then
      raise exception 'attempt_not_found' using errcode = 'P0002';
    end if;
    if a.status = 'graded' then
      return a.submission_id;
    end if;
    if a.status not in ('grading', 'grading_failed') then
      raise exception 'attempt_state:%', a.status using errcode = 'P0001';
    end if;
  end if;
  insert into submissions (user_id, task_id, kind, variant_seed, answer, grading, meta)
  values (p_owner, p_submission->>'task_id', coalesce(p_submission->>'kind', 'sql'), (p_submission->>'variant_seed')::int,
          coalesce(p_submission->>'answer', ''), p_submission->'grading', coalesce(p_submission->'meta', '{}'::jsonb))
  returning id into sid;
  insert into evidence (user_id, competency, level, outcome, ai_verified, source_submission, source_kind, reason, confidence, assessed_at)
  select p_owner, e->>'competency', (e->>'level')::int, e->>'outcome', coalesce((e->>'ai_verified')::boolean, false), sid,
         e->>'source_kind', e->>'reason', e->>'confidence', coalesce((e->>'assessed_at')::timestamptz, now())
  from jsonb_array_elements(p_evidence) e;
  if p_attempt is not null then
    update assessment_attempts set status = 'graded', submission_id = sid, graded_at = now(), updated_at = now(), last_error = null
    where id = p_attempt;
  end if;
  return sid;
end $$;

-- Viva completion: turns/result update + L3 evidence in one transaction.
create or replace function finish_viva(p_owner uuid, p_viva uuid, p_turns jsonb, p_result jsonb, p_evidence jsonb default '[]'::jsonb)
returns void language plpgsql set search_path = public as $$
declare v viva_sessions%rowtype;
begin
  select * into v from viva_sessions where id = p_viva for update;
  if not found or v.user_id <> p_owner then raise exception 'viva_not_found' using errcode = 'P0002'; end if;
  if v.result is not null then return; end if;
  update viva_sessions set turns = p_turns, result = p_result where id = p_viva;
  insert into evidence (user_id, competency, level, outcome, ai_verified, source_submission, source_kind, reason, confidence, assessed_at)
  select p_owner, e->>'competency', (e->>'level')::int, e->>'outcome', false, (e->>'source_submission')::uuid,
         'viva', e->>'reason', e->>'confidence', coalesce((e->>'assessed_at')::timestamptz, now())
  from jsonb_array_elements(p_evidence) e;
end $$;

-- ------------------------------------------------------------------ 6. passport sharing
create table if not exists passport_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  token_hash text not null unique check (char_length(token_hash) = 64),   -- sha256 hex; the token itself is never stored
  label text check (label is null or char_length(label) <= 80),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  view_count int not null default 0 check (view_count >= 0),
  last_viewed_at timestamptz,
  check (expires_at is null or expires_at > created_at),
  check (revoked_at is null or revoked_at >= created_at)
);
create index if not exists passport_shares_user on passport_shares(user_id, created_at desc);

create table if not exists passport_events (
  id bigserial primary key,
  share_id uuid references passport_shares(id),
  user_id uuid not null,
  event text not null check (event in ('share_created','share_revoked','viewed','denied_revoked','denied_expired','public_enabled','public_disabled')),
  at timestamptz not null default now()
);
create index if not exists passport_events_user on passport_events(user_id, at desc);

-- ------------------------------------------------------------------ 7. billing (records only; no client writes)
create table if not exists payment_events (
  id bigserial primary key,
  provider text not null check (provider in ('razorpay')),
  event_id text not null,
  event_type text not null,
  signature_valid boolean not null,
  payload jsonb not null,
  status text not null default 'received' check (status in ('received','processed','ignored','failed')),
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('razorpay')),
  provider_payment_id text not null,
  provider_order_id text,
  user_id uuid references profiles(id) on delete set null,
  plan_code text not null,
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (char_length(currency) = 3),
  status text not null check (status in ('captured','refunded')),
  captured_at timestamptz not null,
  refunded_at timestamptz,
  event_id bigint references payment_events(id),
  unique (provider, provider_payment_id),
  check (status <> 'refunded' or refunded_at is not null)
);
create index if not exists payments_user on payments(user_id);

create table if not exists entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  feature text not null,
  status text not null check (status in ('active','revoked')),
  source text not null check (source in ('payment','grant')),
  source_ref text not null,                         -- payment id or grant reference
  valid_from timestamptz not null,
  valid_to timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz not null default now(),
  unique (user_id, feature, source_ref),
  check (valid_to is null or valid_to > valid_from),
  check (status <> 'revoked' or revoked_at is not null)
);
create index if not exists entitlements_active on entitlements(user_id, feature) where status = 'active';

-- ------------------------------------------------------------------ 8. durable jobs
create table if not exists jobs (
  id bigserial primary key,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text unique,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','dead')),
  attempts int not null default 0 check (attempts >= 0),
  max_attempts int not null default 5 check (max_attempts > 0),
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists jobs_ready on jobs(kind, run_after) where status in ('queued','failed','running');

-- Lease up to p_limit runnable jobs: queued/failed jobs that are due, or running jobs whose lease
-- expired (a crashed worker). SKIP LOCKED lets several workers drain concurrently.
create or replace function claim_jobs(p_kinds text[], p_limit int, p_lease_seconds int, p_worker text)
returns setof jobs language sql set search_path = public as $$
  update jobs j set status = 'running', attempts = j.attempts + 1, locked_until = now() + make_interval(secs => p_lease_seconds),
         locked_by = p_worker, updated_at = now()
  where j.id in (
    select id from jobs
    where kind = any(p_kinds)
      and ((status in ('queued','failed') and run_after <= now()) or (status = 'running' and locked_until < now()))
    order by run_after, id
    for update skip locked
    limit p_limit)
  returning j.*;
$$;

create or replace function complete_job(p_id bigint, p_worker text) returns boolean language sql set search_path = public as $$
  update jobs set status = 'succeeded', finished_at = now(), updated_at = now(), locked_until = null, last_error = null
  where id = p_id and status = 'running' and locked_by = p_worker
  returning true;
$$;

-- Failed run: retry with exponential backoff (30 s x 2^attempts, max 1 h) or dead-letter.
create or replace function fail_job(p_id bigint, p_worker text, p_error text) returns text language plpgsql set search_path = public as $$
declare j jobs%rowtype;
begin
  select * into j from jobs where id = p_id and status = 'running' and locked_by = p_worker for update;
  if not found then return 'not_owner'; end if;
  if j.attempts >= j.max_attempts then
    update jobs set status = 'dead', last_error = left(p_error, 2000), finished_at = now(), updated_at = now(), locked_until = null where id = p_id;
    return 'dead';
  end if;
  update jobs set status = 'failed', last_error = left(p_error, 2000), locked_until = null, updated_at = now(),
         run_after = now() + make_interval(secs => least(3600, 30 * power(2, j.attempts)::int)) where id = p_id;
  return 'failed';
end $$;

-- ------------------------------------------------------------------ 9. erasure (DPDP)
create table if not exists erasure_log (
  id bigserial primary key,
  subject_hash text not null,          -- sha256 of the user id; no personal data retained
  requested_at timestamptz not null default now(),
  counts jsonb not null
);

-- Deletes everything held about a user except payment records required for accounting (their
-- user link is nulled by the FK). The only code path allowed to delete evidence.
create or replace function erase_user(p_user uuid) returns jsonb language plpgsql set search_path = public as $$
declare c jsonb := '{}'::jsonb; n int;
begin
  perform set_config('meritly.erasure', 'on', true);
  delete from passport_events where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('passport_events', n);
  delete from passport_shares where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('passport_shares', n);
  delete from entitlements where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('entitlements', n);
  delete from evidence where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('evidence', n);
  delete from viva_sessions where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('viva_sessions', n);
  delete from roadmaps where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('roadmaps', n);
  delete from assessment_attempts where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('attempts', n);
  delete from submissions where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('submissions', n);
  delete from llm_calls where session_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('llm_calls', n);
  update payments set user_id = null where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('payments_unlinked', n);
  delete from profiles where id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('profiles', n);
  insert into erasure_log (subject_hash, counts) values (encode(sha256(p_user::text::bytea), 'hex'), c);
  return c;
end $$;

-- ------------------------------------------------------------------ 10. access control for new objects
alter table assessment_attempts enable row level security;
alter table passport_shares enable row level security;
alter table passport_events enable row level security;
alter table payment_events enable row level security;
alter table payments enable row level security;
alter table entitlements enable row level security;
alter table jobs enable row level security;
alter table erasure_log enable row level security;

revoke all on assessment_attempts, passport_shares, passport_events, payment_events, payments, entitlements, jobs, erasure_log from anon, authenticated;
grant select on assessment_attempts, passport_shares, payments, entitlements to authenticated;

-- Owners may READ their own rows. The attempt's answer/commitment reveal nothing hidden.
create policy "own attempts read" on assessment_attempts for select to authenticated using (auth.uid() = user_id);
create policy "own shares read" on passport_shares for select to authenticated using (auth.uid() = user_id);
create policy "own payments read" on payments for select to authenticated using (auth.uid() = user_id);
create policy "own entitlements read" on entitlements for select to authenticated using (auth.uid() = user_id);
-- payment_events, passport_events, jobs, erasure_log: service role only (no policies, no grants).

revoke all on function record_submission(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function finish_viva(uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function claim_jobs(text[], int, int, text) from public, anon, authenticated;
revoke all on function complete_job(bigint, text) from public, anon, authenticated;
revoke all on function fail_job(bigint, text, text) from public, anon, authenticated;
revoke all on function erase_user(uuid) from public, anon, authenticated;
grant execute on function record_submission(uuid, uuid, jsonb, jsonb), finish_viva(uuid, uuid, jsonb, jsonb, jsonb), claim_jobs(text[], int, int, text), complete_job(bigint, text), fail_job(bigint, text, text), erase_user(uuid) to service_role;
