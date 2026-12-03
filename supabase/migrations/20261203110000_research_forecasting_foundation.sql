-- Research and forecasting foundation: raw external signal events and immutable forecast trials.
create table if not exists public.mc_research_signals (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  source_event_id text not null,
  chain text,
  mint text,
  symbol text,
  event_type text not null,
  side text,
  actor_ref text,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  price_usd numeric,
  market_cap_usd numeric,
  liquidity_usd numeric,
  volume_usd numeric,
  payload jsonb not null default '{}'::jsonb,
  payload_sha256 text,
  visibility text not null default 'private' check (visibility in ('private','public')),
  unique(source, source_event_id)
);
create index if not exists mc_research_signals_mint_time_idx on public.mc_research_signals(mint, occurred_at desc);
create index if not exists mc_research_signals_source_time_idx on public.mc_research_signals(source, occurred_at desc);
alter table public.mc_research_signals enable row level security;
revoke all on public.mc_research_signals from anon, authenticated;
grant all on public.mc_research_signals to service_role;

create table if not exists public.mc_forecast_trials (
  id uuid primary key default gen_random_uuid(),
  subject_key text not null,
  subject_type text not null check (subject_type in ('token','sector','market')),
  horizon_hours integer not null check (horizon_hours in (1,6,24,72,168)),
  generated_at timestamptz not null default now(),
  target_at timestamptz not null,
  model_version text not null,
  probability_up numeric check (probability_up between 0 and 1),
  probability_down numeric check (probability_down between 0 and 1),
  probability_flat numeric check (probability_flat between 0 and 1),
  expected_return_pct numeric,
  confidence_level text not null default 'abstain' check (confidence_level in ('low','medium','high','abstain')),
  status text not null default 'pending' check (status in ('pending','resolved','invalid')),
  outcome_return_pct numeric,
  outcome_label text check (outcome_label in ('up','down','flat')),
  brier_score numeric,
  feature_snapshot jsonb not null default '{}'::jsonb,
  evidence jsonb not null default '[]'::jsonb,
  visibility text not null default 'private' check (visibility in ('private','public'))
);
create index if not exists mc_forecast_trials_subject_time_idx on public.mc_forecast_trials(subject_key, generated_at desc);
create index if not exists mc_forecast_trials_pending_idx on public.mc_forecast_trials(status, target_at);
alter table public.mc_forecast_trials enable row level security;
revoke all on public.mc_forecast_trials from anon, authenticated;
grant all on public.mc_forecast_trials to service_role;

create table if not exists public.mc_forecast_model_metrics (
  id uuid primary key default gen_random_uuid(),
  model_version text not null,
  subject_type text not null,
  horizon_hours integer not null,
  evaluated_at timestamptz not null default now(),
  sample_count integer not null default 0,
  directional_accuracy numeric,
  brier_score numeric,
  baseline_brier_score numeric,
  calibration_error numeric,
  metrics jsonb not null default '{}'::jsonb,
  visibility text not null default 'private' check (visibility in ('private','public'))
);
create index if not exists mc_forecast_model_metrics_latest_idx on public.mc_forecast_model_metrics(model_version, subject_type, horizon_hours, evaluated_at desc);
alter table public.mc_forecast_model_metrics enable row level security;
revoke all on public.mc_forecast_model_metrics from anon, authenticated;
grant all on public.mc_forecast_model_metrics to service_role;
