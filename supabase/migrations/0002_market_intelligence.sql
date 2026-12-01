-- Labour-market intelligence engine (Persona 02). Mirrors the committed file records in
-- data/competency/ and data/intel/ so they can move into Postgres when ingestion runs
-- in production. Three layers are kept apart: raw source data, normalised records, derived
-- snapshots. Raw data and run logs are service-role only. Snapshots are immutable.
--
-- NOT YET APPLIED to any environment by this change. The app reads the committed files today.

-- ------------------------------------------------------------ canonical competency model
create table if not exists competencies (
  id text primary key,
  label text not null,
  description text not null,
  domain text not null,
  parent_id text references competencies(id),
  related_technologies text[] not null default '{}',
  prerequisites text[] not null default '{}',
  pathways jsonb not null default '{}'::jsonb,          -- {"data_analyst": "core", ...}
  assessment jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active','deprecated')),
  replaced_by text references competencies(id),
  version int not null,
  model_version text not null,
  provenance jsonb not null,
  review jsonb not null,
  last_verified date
);

create table if not exists competency_aliases (
  competency_id text not null references competencies(id),
  alias text not null,
  kind text not null check (kind in ('synonym','abbreviation','spelling','technology','pattern')),
  pattern text,
  ambiguous boolean not null default false,
  context jsonb,
  model_version text not null,
  primary key (competency_id, alias, model_version)
);

-- External reference concepts (ESCO, ISCO-08, NCO 2015, O*NET), always with scheme version.
create table if not exists external_concepts (
  scheme text not null check (scheme in ('esco_skill','esco_occupation','isco08','nco2015','onet_soc','onet_element')),
  concept_id text not null,                 -- URI for ESCO, code otherwise
  scheme_version text not null,
  label text not null,
  alt_labels text[] not null default '{}',
  code text,
  description text,
  parent_id text,
  attributes jsonb not null default '{}'::jsonb,   -- essential/optional skills, NCO 2004 codes, page refs...
  extraction jsonb,                                -- NCO: method, confidence, issues
  review jsonb,                                    -- NCO: auto_extracted | agent_spot_checked | human_verified
  source_url text,
  licence text not null,
  retrieved_at timestamptz not null,
  primary key (scheme, concept_id, scheme_version)
);

-- Proposed / reviewed mappings. Append-only: a review inserts a row that supersedes the proposal.
create table if not exists concept_mappings (
  id bigserial primary key,
  mapping_key text not null,                -- "competency:sql->esco_skill:<uri>"
  subject_type text not null check (subject_type in ('competency','pathway')),
  subject_id text not null,
  scheme text not null,
  target_id text not null,
  target_version text not null,
  relation text not null check (relation in ('exact','close','broad','narrow','related')),
  confidence numeric(3,2) not null check (confidence between 0 and 1),
  method text not null,
  evidence text not null,
  status text not null check (status in ('proposed','accepted','rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text,
  supersedes text,
  created_at timestamptz not null default now(),
  check (status = 'proposed' or reviewed_by is not null),
  check (relation <> 'exact' or status = 'accepted')
);
create index if not exists concept_mappings_key on concept_mappings(mapping_key, created_at desc);

-- ------------------------------------------------------------ ingestion
create table if not exists ingestion_runs (
  run_id text primary key,
  source text not null,
  kind text not null check (kind in ('reference','postings','processing','snapshot')),
  status text not null check (status in ('success','partial','failed','skipped_unconfigured')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  params jsonb not null default '{}'::jsonb,
  counts jsonb not null default '{}'::jsonb,
  requests jsonb not null default '{}'::jsonb,
  errors text[] not null default '{}',
  versions jsonb not null default '{}'::jsonb,
  notes text[] not null default '{}'
);

-- Raw layer: provider payloads as received (full text). Service role only; purged by retain_until.
create table if not exists raw_postings (
  source text not null,
  source_record_id text not null,
  batch_id text not null,
  run_id text references ingestion_runs(run_id),
  payload jsonb not null,
  payload_sha256 text not null,
  licence text not null,
  retrieved_at timestamptz not null,
  retain_until timestamptz,
  primary key (source, source_record_id, batch_id)
);

-- Normalised layer: one row per posting and pipeline version (re-processing adds rows; old ones stay).
create table if not exists job_postings (
  id text not null,                          -- li-<id>, adz-<id>, mn-<id>
  pipeline_version text not null,
  source text not null,
  source_record_id text not null,
  batch_ids text[] not null,
  licence text not null,
  raw_sha256 text not null,
  url text,
  title text not null,
  company text,
  company_norm text,
  location jsonb not null,
  posted_at date,
  retrieved_at timestamptz not null,
  contract jsonb,
  salary jsonb not null,                     -- kind: advertised | predicted | none
  text_meta jsonb not null,                  -- completeness, chars, excerpt (<= 200 chars)
  status text not null check (status in ('valid','rejected','duplicate')),
  rejection_reason text,
  duplicate_of text,
  duplicate_reason text,
  quality_flags text[] not null default '{}',
  families jsonb not null default '[]'::jsonb,
  reference_matches jsonb not null default '{}'::jsonb,
  experience jsonb not null,
  unmapped_terms text[] not null default '{}',
  versions jsonb not null,
  primary key (id, pipeline_version)
);
create index if not exists job_postings_status on job_postings(status, pipeline_version);

create table if not exists posting_skills (
  posting_id text not null,
  pipeline_version text not null,
  competency_id text not null,
  class text not null check (class in ('required','preferred','mentioned')),
  score numeric(3,2) not null,
  confidence text not null check (confidence in ('high','medium','low')),
  counted boolean not null,
  mentions jsonb not null,                   -- alias, validation, section, excerpt
  extractor_version text not null,
  primary key (posting_id, pipeline_version, competency_id),
  foreign key (posting_id, pipeline_version) references job_postings(id, pipeline_version)
);

-- ------------------------------------------------------------ derived layer
-- Immutable: id is a content hash of scope, as_of, versions and input postings.
create table if not exists market_snapshots_v2 (
  id text primary key,
  as_of timestamptz not null,
  family text not null,
  segment text not null check (segment in ('all','entry','entry_plausible')),
  geography text not null,
  n int not null,
  displayable boolean not null,
  body jsonb not null,                       -- full MarketSnapshotV2 (competencies, cooccurrence, cities...)
  internal_only boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists market_snapshots_v2_scope on market_snapshots_v2(family, segment, geography, as_of desc);

create or replace function forbid_snapshot_change() returns trigger language plpgsql as $$
begin
  raise exception 'market snapshots are immutable; build a new snapshot instead';
end $$;
drop trigger if exists market_snapshots_v2_immutable on market_snapshots_v2;
create trigger market_snapshots_v2_immutable before update or delete on market_snapshots_v2
  for each row execute function forbid_snapshot_change();

-- ------------------------------------------------------------ access
alter table competencies enable row level security;
alter table competency_aliases enable row level security;
alter table external_concepts enable row level security;
alter table concept_mappings enable row level security;
alter table ingestion_runs enable row level security;
alter table raw_postings enable row level security;
alter table job_postings enable row level security;
alter table posting_skills enable row level security;
alter table market_snapshots_v2 enable row level security;

-- Public read for the model, reference data, mappings and displayable snapshots. No client writes:
-- every write goes through the service role from ingestion scripts.
create policy "public competencies" on competencies for select using (true);
create policy "public aliases" on competency_aliases for select using (true);
create policy "public concepts" on external_concepts for select using (true);
create policy "public mappings" on concept_mappings for select using (true);
create policy "public snapshots v2" on market_snapshots_v2 for select using (not internal_only);
-- raw_postings, job_postings, posting_skills, ingestion_runs: service role only (no policies).
