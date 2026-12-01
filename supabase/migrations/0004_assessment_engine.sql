-- 0004 Assessment engine (Persona 04). Docs: docs/assessment/ENGINE.md.
--
-- Why: attempts must pin the assessment version, test suite, dataset generator and grading rules
-- for their whole life; code assessments need asynchronous states (queued, executing); raw test
-- outcomes (which can contain hidden-dataset output) must be stored server-side only, apart from
-- the student-safe grading; evidence must carry provenance.
-- Existing rows: none modified. New checks on legacy data are NOT VALID. 0003 attempts are new
-- (no production data), so their CHECK constraints are rebuilt with the extended state set.

-- ------------------------------------------------------------------ attempts: pins + async states
alter table assessment_attempts
  add column if not exists assessment_id text,
  add column if not exists assessment_version text,
  add column if not exists suite_version text,
  add column if not exists dataset_version text,
  add column if not exists grading_version text,
  add column if not exists executor text,
  add column if not exists execution_state jsonb;

do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'assessment_attempts'::regclass and contype = 'c' loop
    execute format('alter table assessment_attempts drop constraint %I', c.conname);
  end loop;
end $$;

alter table assessment_attempts
  add constraint attempts_status_chk check (status in ('issued','queued','executing','grading','graded','grading_failed','expired','cancelled')),
  add constraint attempts_kind_chk check (kind in ('sql','project','code')),
  add constraint attempts_answer_chk check (answer is null or char_length(answer) <= 65536),
  add constraint attempts_expiry_chk check (expires_at > issued_at),
  add constraint attempts_graded_chk check (status <> 'graded' or (submission_id is not null and graded_at is not null)),
  add constraint attempts_submitted_chk check (status not in ('queued','executing','grading','graded','grading_failed') or (answer is not null and submitted_at is not null)),
  add constraint attempts_project_chk check (kind <> 'project' or project_id is not null),
  add constraint attempts_runs_chk check (grading_runs >= 0);
-- New attempts must pin a version (legacy 0003 rows may not).
alter table assessment_attempts add constraint attempts_version_pinned check (assessment_version is not null and assessment_id is not null) not valid;

-- Pins and the submitted answer never change once set.
create or replace function meritly_attempt_pins() returns trigger language plpgsql as $$
begin
  if (old.assessment_version is not null and (new.assessment_id is distinct from old.assessment_id or new.assessment_version is distinct from old.assessment_version
        or new.suite_version is distinct from old.suite_version or new.dataset_version is distinct from old.dataset_version or new.grading_version is distinct from old.grading_version))
     or new.variant_seed is distinct from old.variant_seed or new.hidden_seed_commitment is distinct from old.hidden_seed_commitment
     or new.user_id is distinct from old.user_id or new.task_id is distinct from old.task_id
     or (old.answer is not null and new.answer is distinct from old.answer) then
    raise exception 'attempt % pins (version, suite, dataset, grading, seeds, answer) are immutable', old.id using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists attempts_pins on assessment_attempts;
create trigger attempts_pins before update on assessment_attempts for each row execute function meritly_attempt_pins();

create index if not exists attempts_async on assessment_attempts(status, updated_at) where status in ('queued','executing');

-- ------------------------------------------------------------------ submissions + evidence
alter table submissions drop constraint if exists submissions_kind_chk;
alter table submissions add constraint submissions_kind_chk check (kind in ('sql','writing','audit','taste','project','code')) not valid;
alter table evidence add column if not exists provenance jsonb;

-- ------------------------------------------------------------------ raw results (server-only)
create table if not exists assessment_results (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid unique references assessment_attempts(id),
  submission_id uuid not null unique references submissions(id),
  user_id uuid not null references profiles(id),
  assessment_id text not null,
  assessment_version text not null,
  suite_version text not null,
  dataset_version text not null,
  grading_version text not null,
  executor text not null,
  score numeric(4,1) not null check (score between 0 and 100),
  passed boolean not null,
  dimensions jsonb not null,
  raw_outcomes jsonb not null,
  execution_meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists assessment_results_user on assessment_results(user_id, created_at desc);
create index if not exists assessment_results_assessment on assessment_results(assessment_id, assessment_version, created_at desc);

create or replace function meritly_results_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('meritly.erasure', true) = 'on' then return old; end if;
  raise exception 'assessment results are immutable (% blocked)', tg_op using errcode = 'P0001';
end $$;
drop trigger if exists assessment_results_immutable on assessment_results;
create trigger assessment_results_immutable before update or delete on assessment_results for each row execute function meritly_results_immutable();

alter table assessment_results enable row level security;
revoke all on assessment_results from anon, authenticated;

-- ------------------------------------------------------------------ atomic recording (v2)
-- submission + evidence (with provenance) + raw result + attempt -> graded, in one transaction.
-- Idempotent per attempt. Allowed from grading, executing or grading_failed.
create or replace function record_submission_v2(p_owner uuid, p_attempt uuid, p_submission jsonb, p_evidence jsonb, p_result jsonb)
returns uuid language plpgsql set search_path = public as $$
declare
  a assessment_attempts%rowtype;
  sid uuid;
begin
  if p_attempt is not null then
    select * into a from assessment_attempts where id = p_attempt for update;
    if not found or a.user_id <> p_owner then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
    if a.status = 'graded' then return a.submission_id; end if;
    if a.status not in ('grading', 'executing', 'grading_failed') then raise exception 'attempt_state:%', a.status using errcode = 'P0001'; end if;
  end if;
  insert into submissions (user_id, task_id, kind, variant_seed, answer, grading, meta)
  values (p_owner, p_submission->>'task_id', coalesce(p_submission->>'kind', 'sql'), (p_submission->>'variant_seed')::int,
          coalesce(p_submission->>'answer', ''), p_submission->'grading', coalesce(p_submission->'meta', '{}'::jsonb))
  returning id into sid;
  insert into evidence (user_id, competency, level, outcome, ai_verified, source_submission, source_kind, reason, confidence, assessed_at, provenance)
  select p_owner, e->>'competency', (e->>'level')::int, e->>'outcome', coalesce((e->>'ai_verified')::boolean, false), sid,
         e->>'source_kind', e->>'reason', e->>'confidence', coalesce((e->>'assessed_at')::timestamptz, now()), e->'provenance'
  from jsonb_array_elements(coalesce(p_evidence, '[]'::jsonb)) e;
  if p_result is not null then
    insert into assessment_results (attempt_id, submission_id, user_id, assessment_id, assessment_version, suite_version, dataset_version, grading_version, executor, score, passed, dimensions, raw_outcomes, execution_meta)
    values (p_attempt, sid, p_owner, p_result->>'assessment_id', p_result->>'assessment_version', p_result->>'suite_version', p_result->>'dataset_version', p_result->>'grading_version',
            p_result->>'executor', (p_result->>'score')::numeric, (p_result->>'passed')::boolean, p_result->'dimensions', p_result->'raw_outcomes', coalesce(p_result->'execution_meta', '{}'::jsonb));
  end if;
  if p_attempt is not null then
    update assessment_attempts set status = 'graded', submission_id = sid, graded_at = now(), updated_at = now(), last_error = null where id = p_attempt;
  end if;
  return sid;
end $$;

-- erase_user now also removes raw assessment results (before their submissions).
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
  delete from assessment_results where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('assessment_results', n);
  delete from assessment_attempts where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('attempts', n);
  delete from submissions where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('submissions', n);
  delete from llm_calls where session_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('llm_calls', n);
  update payments set user_id = null where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('payments_unlinked', n);
  delete from profiles where id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('profiles', n);
  insert into erasure_log (subject_hash, counts) values (encode(sha256(p_user::text::bytea), 'hex'), c);
  return c;
end $$;

revoke all on function record_submission_v2(uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function record_submission_v2(uuid, uuid, jsonb, jsonb, jsonb) to service_role;
revoke all on function erase_user(uuid) from public, anon, authenticated;
grant execute on function erase_user(uuid) to service_role;
