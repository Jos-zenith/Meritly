-- 0006 Evidence engine (Persona 06). Docs: docs/evidence/ENGINE.md.
--
-- Why: evidence needs a lifecycle (accept after review, revoke, supersede, reinstate) without ever
-- rewriting the append-only ledger, and the database must refuse duplicate evidence for the same
-- completed event regardless of which code path records it.
--
-- Additive: a new table, a new trigger on evidence, erase_user extended. Existing evidence rows are
-- not modified. Apply it BEFORE deploying the Persona 06 code, which reads evidence_events; older
-- code ignores the new table and trigger.

-- ------------------------------------------------------------------ lifecycle events (append-only)
create table if not exists evidence_events (
  id uuid primary key default gen_random_uuid(),
  evidence_id uuid not null references evidence(id),
  user_id uuid not null references profiles(id),
  event text not null check (event in ('accepted','rejected','revoked','superseded','reinstated')),
  reason text not null check (char_length(reason) between 3 and 1000),
  actor text not null check (actor = 'system' or actor ~ '^(reviewer|operator):[A-Za-z0-9_.@ -]{1,80}$'),
  rule_version text not null,
  superseded_by uuid references evidence(id),
  created_at timestamptz not null default now()
);
create index if not exists evidence_events_user on evidence_events(user_id, created_at);
create index if not exists evidence_events_evidence on evidence_events(evidence_id, created_at);

-- An event must belong to the same user as its evidence row.
create or replace function meritly_evidence_event_owner() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from evidence e where e.id = new.evidence_id and e.user_id = new.user_id) then
    raise exception 'evidence event user does not match the evidence row' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists evidence_events_owner on evidence_events;
create trigger evidence_events_owner before insert on evidence_events for each row execute function meritly_evidence_event_owner();

create or replace function meritly_evidence_events_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('meritly.erasure', true) = 'on' then return old; end if;
  raise exception 'evidence events are append-only (% blocked)', tg_op using errcode = 'P0001';
end $$;
drop trigger if exists evidence_events_append_only on evidence_events;
create trigger evidence_events_append_only before update or delete on evidence_events for each row execute function meritly_evidence_events_append_only();

alter table evidence_events enable row level security;
revoke insert, update, delete, truncate on evidence_events from anon, authenticated;
create policy "own evidence events read" on evidence_events for select to authenticated using (auth.uid() = user_id);

-- ------------------------------------------------------------------ duplicate guard on evidence
-- Processing the same completed event twice must not award duplicate evidence: an exact repeat of
-- (user, competency, source submission, source kind, level, outcome) is skipped, not inserted.
create or replace function meritly_evidence_no_duplicate() returns trigger language plpgsql as $$
begin
  if new.source_submission is not null and exists (
    select 1 from evidence e
    where e.user_id = new.user_id and e.competency = new.competency and e.source_submission = new.source_submission
      and e.source_kind = new.source_kind and e.level = new.level and e.outcome = new.outcome
  ) then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists evidence_no_duplicate on evidence;
create trigger evidence_no_duplicate before insert on evidence for each row execute function meritly_evidence_no_duplicate();

-- ------------------------------------------------------------------ erasure covers the new table
create or replace function erase_user(p_user uuid) returns jsonb language plpgsql set search_path = public as $$
declare c jsonb := '{}'::jsonb; n int;
begin
  perform set_config('meritly.erasure', 'on', true);
  delete from passport_events where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('passport_events', n);
  delete from passport_shares where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('passport_shares', n);
  delete from entitlements where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('entitlements', n);
  delete from evidence_events where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('evidence_events', n);
  delete from evidence where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('evidence', n);
  delete from viva_sessions where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('viva_sessions', n);
  delete from roadmaps where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('roadmaps', n);
  delete from ai_evaluations where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('ai_evaluations', n);
  delete from assessment_results where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('assessment_results', n);
  delete from assessment_attempts where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('attempts', n);
  delete from submissions where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('submissions', n);
  delete from llm_calls where session_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('llm_calls', n);
  update payments set user_id = null where user_id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('payments_unlinked', n);
  delete from profiles where id = p_user; get diagnostics n = row_count; c := c || jsonb_build_object('profiles', n);
  insert into erasure_log (subject_hash, counts) values (encode(sha256(p_user::text::bytea), 'hex'), c);
  return c;
end $$;
revoke all on function erase_user(uuid) from public, anon, authenticated;
grant execute on function erase_user(uuid) to service_role;
