-- 0005 AI layer (Persona 05). Docs: docs/ai/ARCHITECTURE.md.
--
-- Why: AI outputs must be traceable (provider, model, prompt/schema/rubric versions, input reference,
-- validation result, usage, cost) and stored APART from deterministic grading and evidence.
--
-- Purely additive: new nullable columns and a new table. Safe to apply BEFORE deploying the code
-- that uses it (older code ignores the new columns). Apply it before the Persona 05 deploy: the new
-- code logs the extra columns, and inserts would be rejected without them (calls are then not
-- counted for rate limiting).

-- ------------------------------------------------------------------ call log: governance columns
alter table llm_calls
  add column if not exists provider text,
  add column if not exists prompt_version text,
  add column if not exists error_class text,
  add column if not exists cost_usd numeric(12,6);
create index if not exists llm_calls_feature on llm_calls(call_type, prompt_version, at desc);

-- ------------------------------------------------------------------ qualitative AI evaluations
create table if not exists ai_evaluations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  target_kind text not null check (target_kind in ('submission')),
  target_id uuid not null references submissions(id),
  feature text not null,
  provider text not null,
  model text not null,
  prompt_version text not null,
  schema_version text not null,
  rubric_version text,
  input_ref text not null,
  status text not null check (status in ('ok','uncertain','needs_review','unavailable','invalid')),
  review_status text not null default 'not_required' check (review_status in ('not_required','pending','reviewed')),
  student_input text not null check (char_length(student_input) <= 4000),
  output jsonb,
  validation jsonb not null default '{"ok": true, "errors": []}'::jsonb,
  usage jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ai_evaluations_target on ai_evaluations(user_id, target_id, created_at desc);
create index if not exists ai_evaluations_review on ai_evaluations(review_status, created_at) where review_status = 'pending';

-- Append-only: only review_status may change (by the service role, for the review workflow);
-- rows disappear only through erase_user.
create or replace function meritly_ai_evaluation_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('meritly.erasure', true) = 'on' then return old; end if;
    raise exception 'ai evaluations are append-only' using errcode = 'P0001';
  end if;
  if (to_jsonb(new) - 'review_status') is distinct from (to_jsonb(old) - 'review_status') then
    raise exception 'ai evaluation % is immutable except review_status', old.id using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists ai_evaluations_immutable on ai_evaluations;
create trigger ai_evaluations_immutable before update or delete on ai_evaluations for each row execute function meritly_ai_evaluation_immutable();

alter table ai_evaluations enable row level security;
revoke insert, update, delete, truncate on ai_evaluations from anon, authenticated;
create policy "own ai evaluations read" on ai_evaluations for select to authenticated using (auth.uid() = user_id);

-- ------------------------------------------------------------------ erasure covers the new table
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
