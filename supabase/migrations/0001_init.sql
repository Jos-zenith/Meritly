-- Meritly schema (Section 5), with two decisions recorded in docs/ARCHITECTURE.md:
--  * evidence gains `outcome` and `source_kind` so failed attempts ("demonstrated weakness")
--    are distinct from unassessed, and AI-verified rows are distinct from levels.
--  * submissions gain `kind` and `meta` (audit marks/hints, generated-project briefs).
--  * llm_calls stores the per-call log used for rate limiting and cost/latency stats.

create extension if not exists pgcrypto;

create table if not exists profiles (
  id uuid primary key,
  handle text unique not null,
  display_name text,
  education text,
  year int,
  interests text[] default '{}',
  claimed_skills text[] default '{}',
  hours_per_week int default 8,
  target_weeks int,
  target_role text,
  passport_public boolean default false,
  is_demo boolean default false,
  created_at timestamptz default now()
);

create table if not exists jds (
  id text primary key,
  source text not null,
  url text,
  title text not null,
  company text,
  location text,
  posted_at date,
  retrieved_at timestamptz not null,
  role text,
  excerpt text check (char_length(excerpt) <= 200),
  extraction jsonb,
  status text check (status in ('ok','needs_review'))
);

create table if not exists market_snapshots (
  id uuid primary key,
  role text not null,
  built_at timestamptz not null,
  weights jsonb not null,
  jd_ids text[] not null
);
create index if not exists market_snapshots_role_built on market_snapshots(role, built_at desc);

create table if not exists tasks (
  id text primary key,
  role text,
  kind text check (kind in ('sql','writing','audit','taste')),
  title text,
  competencies text[],
  est_minutes int,
  spec jsonb
);

create table if not exists submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  task_id text not null,
  kind text not null default 'sql',
  variant_seed int,
  answer text,
  grading jsonb,
  meta jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create index if not exists submissions_user on submissions(user_id, created_at desc);

-- Append-only ledger: no UPDATE/DELETE policies are granted.
create table if not exists evidence (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  competency text not null,
  level int not null check (level between 0 and 3),
  outcome text not null check (outcome in ('claimed','passed','failed','verified')),
  ai_verified boolean default false,
  source_submission uuid,
  source_kind text not null,
  reason text,
  confidence text check (confidence in ('high','medium','low')),
  assessed_at timestamptz not null default now()
);
create index if not exists evidence_user on evidence(user_id, competency);

create table if not exists viva_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  submission_id uuid not null,
  turns jsonb default '[]'::jsonb,
  result jsonb,
  created_at timestamptz default now()
);

create table if not exists roadmaps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  generated_at timestamptz default now(),
  plan jsonb not null,
  based_on_snapshot uuid,
  reason text
);
create index if not exists roadmaps_user on roadmaps(user_id, generated_at desc);

create table if not exists llm_cache (
  key text primary key,
  response jsonb not null,
  model text,
  created_at timestamptz default now()
);

create table if not exists llm_calls (
  id bigserial primary key,
  session_id uuid,
  call_type text,
  model text,
  latency_ms int,
  input_tokens int,
  output_tokens int,
  cache_hit boolean,
  ok boolean,
  fallback boolean,
  at timestamptz default now()
);
create index if not exists llm_calls_session on llm_calls(session_id, at desc);

-- ---------------------------------------------------------------- RLS
alter table profiles enable row level security;
alter table submissions enable row level security;
alter table evidence enable row level security;
alter table viva_sessions enable row level security;
alter table roadmaps enable row level security;
alter table llm_calls enable row level security;
alter table llm_cache enable row level security;
alter table jds enable row level security;
alter table market_snapshots enable row level security;
alter table tasks enable row level security;

create policy "own profile read" on profiles for select using (auth.uid() = id);
create policy "own profile insert" on profiles for insert with check (auth.uid() = id);
create policy "own profile update" on profiles for update using (auth.uid() = id);

create policy "own submissions read" on submissions for select using (auth.uid() = user_id);
create policy "own submissions insert" on submissions for insert with check (auth.uid() = user_id);
create policy "own submissions update" on submissions for update using (auth.uid() = user_id);

create policy "own evidence read" on evidence for select using (auth.uid() = user_id);
create policy "own evidence insert" on evidence for insert with check (auth.uid() = user_id);

create policy "own viva read" on viva_sessions for select using (auth.uid() = user_id);
create policy "own viva insert" on viva_sessions for insert with check (auth.uid() = user_id);
create policy "own viva update" on viva_sessions for update using (auth.uid() = user_id);

create policy "own roadmaps read" on roadmaps for select using (auth.uid() = user_id);
create policy "own roadmaps insert" on roadmaps for insert with check (auth.uid() = user_id);

create policy "own llm calls read" on llm_calls for select using (auth.uid() = session_id);
create policy "own llm calls insert" on llm_calls for insert with check (auth.uid() = session_id);

-- Market data and task specs are public read-only; writes only via the service role.
create policy "public jds" on jds for select using (true);
create policy "public snapshots" on market_snapshots for select using (true);
create policy "public tasks" on tasks for select using (true);
-- llm_cache: service role only (no policies => no anon/authenticated access).

-- Public passports are served by a server route that checks passport_public with the
-- service role; no public policy on profiles/evidence is needed.
