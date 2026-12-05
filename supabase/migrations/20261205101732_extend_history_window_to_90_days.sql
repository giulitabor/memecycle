-- Extend pool history to a 90-day target and continue older pages for saturated pools.
update trench_intelligence.historical_pool_backfill q
set completed=false,next_before_timestamp=(extract(epoch from x.oldest_at)::bigint-1),updated_at=now(),last_error=null
from (
  select pool_address,min(bucket_at) oldest_at,count(*) n
  from trench_intelligence.historical_pool_candles where timeframe='hour' group by pool_address
) x
where q.pool_address=x.pool_address and q.completed=true and x.n>=1000
  and x.oldest_at>now()-interval '90 days';

create or replace function public.mc_agentic_historical_outcome_summary()
returns jsonb language sql security invoker
set search_path=trench_intelligence,public,pg_temp
as $$
with trade_h as (
 select h.key horizon,count(*) filter(where h.value->>'label_status'='observed') observed,
  count(*) filter(where h.value->>'label_status'='no_post_horizon_trade') censored,
  count(*) filter(where h.value->>'label_status'='pending') pending
 from trench_intelligence.historical_outcome_samples s cross join lateral jsonb_each(s.outcomes) h group by h.key
),
candle_h as (
 select h.key horizon,count(*) filter(where h.value->>'label_status'='observed') observed,
  count(*) filter(where h.value->>'label_status'='censored_incomplete_candle_coverage') censored,
  count(*) filter(where h.value->>'label_status'='pending') pending
 from trench_intelligence.historical_candle_outcome_samples s cross join lateral jsonb_each(s.outcomes) h group by h.key
),
trade_stats as (
 select count(*) samples,count(distinct token_mint) tokens,count(*) filter(where fully_labeled) fully_labeled,min(entry_at) earliest,max(entry_at) latest
 from trench_intelligence.historical_outcome_samples
),
candle_stats as (
 select count(*) samples,count(distinct token_mint) tokens,count(distinct pool_address) pools,
  count(*) filter(where fully_labeled) fully_labeled,min(entry_at) earliest,max(entry_at) latest
 from trench_intelligence.historical_candle_outcome_samples
),
pool_stats as (
 select count(*) total,count(*) filter(where completed) completed,count(*) filter(where not completed) pending,
  coalesce(sum(candles_saved),0) candles_saved,count(*) filter(where last_error is not null) errors
 from trench_intelligence.historical_pool_backfill
)
select jsonb_build_object(
 'trade_path',jsonb_build_object('samples',trade_stats.samples,'tokens',trade_stats.tokens,'fully_labeled',trade_stats.fully_labeled,
  'earliest',trade_stats.earliest,'latest',trade_stats.latest,
  'horizons',coalesce((select jsonb_object_agg(horizon,jsonb_build_object('observed',observed,'censored',censored,'pending',pending)) from trade_h),'{}'::jsonb)),
 'hourly_candle_path',jsonb_build_object('samples',candle_stats.samples,'tokens',candle_stats.tokens,'pools',candle_stats.pools,
  'fully_labeled',candle_stats.fully_labeled,'earliest',candle_stats.earliest,'latest',candle_stats.latest,
  'horizons',coalesce((select jsonb_object_agg(horizon,jsonb_build_object('observed',observed,'censored',censored,'pending',pending)) from candle_h),'{}'::jsonb)),
 'pool_backfill',jsonb_build_object('total',pool_stats.total,'completed',pool_stats.completed,'pending',pool_stats.pending,
  'candles_saved',pool_stats.candles_saved,'errors',pool_stats.errors),
 'methodology',jsonb_build_object('trade_path','Observed SOL-denominated on-chain buy entries; forward trade labels with explicit no-trade censoring.',
  'hourly_candle_path','GeckoTerminal USD hourly OHLCV; sample entry at the close of each observed hourly candle; 1h/6h/24h/7d paths.',
  'no_imputation',true,'history_window_days',90)
)
from trade_stats,candle_stats,pool_stats;
$$;
revoke all on function public.mc_agentic_historical_outcome_summary() from public,anon,authenticated;
grant execute on function public.mc_agentic_historical_outcome_summary() to service_role;
