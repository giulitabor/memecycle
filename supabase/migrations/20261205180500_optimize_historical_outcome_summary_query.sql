create or replace function public.mc_agentic_historical_outcome_summary()
returns jsonb language sql
set search_path=trench_intelligence,public,pg_temp
set statement_timeout='20s'
as $$
with trade_stats as (
 select count(*) samples,count(distinct token_mint) tokens,
  count(*) filter(where fully_labeled) fully_labeled,min(entry_at) earliest,max(entry_at) latest,
  jsonb_build_object(
   '5m',jsonb_build_object('observed',count(*) filter(where outcomes->'5m'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'5m'->>'label_status'='no_post_horizon_trade'),'pending',count(*) filter(where outcomes->'5m'->>'label_status'='pending')),
   '15m',jsonb_build_object('observed',count(*) filter(where outcomes->'15m'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'15m'->>'label_status'='no_post_horizon_trade'),'pending',count(*) filter(where outcomes->'15m'->>'label_status'='pending')),
   '1h',jsonb_build_object('observed',count(*) filter(where outcomes->'1h'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'1h'->>'label_status'='no_post_horizon_trade'),'pending',count(*) filter(where outcomes->'1h'->>'label_status'='pending')),
   '6h',jsonb_build_object('observed',count(*) filter(where outcomes->'6h'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'6h'->>'label_status'='no_post_horizon_trade'),'pending',count(*) filter(where outcomes->'6h'->>'label_status'='pending')),
   '24h',jsonb_build_object('observed',count(*) filter(where outcomes->'24h'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'24h'->>'label_status'='no_post_horizon_trade'),'pending',count(*) filter(where outcomes->'24h'->>'label_status'='pending')),
   '7d',jsonb_build_object('observed',count(*) filter(where outcomes->'7d'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'7d'->>'label_status'='no_post_horizon_trade'),'pending',count(*) filter(where outcomes->'7d'->>'label_status'='pending'))
  ) horizons
 from trench_intelligence.historical_outcome_samples
),
candle_stats as (
 select count(*) samples,count(distinct token_mint) tokens,count(distinct pool_address) pools,
  count(*) filter(where fully_labeled) fully_labeled,min(entry_at) earliest,max(entry_at) latest,
  jsonb_build_object(
   '1h',jsonb_build_object('observed',count(*) filter(where outcomes->'1h'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'1h'->>'label_status'='censored_incomplete_candle_coverage'),'pending',count(*) filter(where outcomes->'1h'->>'label_status'='pending')),
   '6h',jsonb_build_object('observed',count(*) filter(where outcomes->'6h'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'6h'->>'label_status'='censored_incomplete_candle_coverage'),'pending',count(*) filter(where outcomes->'6h'->>'label_status'='pending')),
   '24h',jsonb_build_object('observed',count(*) filter(where outcomes->'24h'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'24h'->>'label_status'='censored_incomplete_candle_coverage'),'pending',count(*) filter(where outcomes->'24h'->>'label_status'='pending')),
   '7d',jsonb_build_object('observed',count(*) filter(where outcomes->'7d'->>'label_status'='observed'),'censored',count(*) filter(where outcomes->'7d'->>'label_status'='censored_incomplete_candle_coverage'),'pending',count(*) filter(where outcomes->'7d'->>'label_status'='pending'))
  ) horizons
 from trench_intelligence.historical_candle_outcome_samples
),
pool_stats as (
 select count(*) total,count(*) filter(where completed) completed,count(*) filter(where not completed) pending,
  coalesce(sum(candles_saved),0) candles_saved,count(*) filter(where last_error is not null) errors
 from trench_intelligence.historical_pool_backfill
)
select jsonb_build_object(
 'trade_path',jsonb_build_object('samples',trade_stats.samples,'tokens',trade_stats.tokens,'fully_labeled',trade_stats.fully_labeled,
  'earliest',trade_stats.earliest,'latest',trade_stats.latest,'horizons',trade_stats.horizons),
 'hourly_candle_path',jsonb_build_object('samples',candle_stats.samples,'tokens',candle_stats.tokens,'pools',candle_stats.pools,
  'fully_labeled',candle_stats.fully_labeled,'earliest',candle_stats.earliest,'latest',candle_stats.latest,
  'history_window_days',case when candle_stats.earliest is not null and candle_stats.latest is not null
   then floor(extract(epoch from (candle_stats.latest-candle_stats.earliest))/86400)::integer else 0 end,
  'horizons',candle_stats.horizons),
 'pool_backfill',jsonb_build_object('total',pool_stats.total,'completed',pool_stats.completed,'pending',pool_stats.pending,
  'candles_saved',pool_stats.candles_saved,'errors',pool_stats.errors),
 'methodology',jsonb_build_object('trade_path','Observed SOL-denominated on-chain buy entries; forward trade labels with explicit no-trade censoring.',
  'hourly_candle_path','GeckoTerminal USD hourly OHLCV; sample entry at the close of each observed hourly candle; 1h/6h/24h/7d paths.',
  'no_imputation',true,'history_window_days',case when candle_stats.earliest is not null and candle_stats.latest is not null
   then floor(extract(epoch from (candle_stats.latest-candle_stats.earliest))/86400)::integer else 0 end)
)
from trade_stats,candle_stats,pool_stats;
$$;
revoke all on function public.mc_agentic_historical_outcome_summary() from public,anon,authenticated;
grant execute on function public.mc_agentic_historical_outcome_summary() to service_role;
