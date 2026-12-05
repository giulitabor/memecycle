create or replace function public.mc_refresh_market_data_summary_cache()
returns jsonb language plpgsql security definer
set search_path=market_data,public,pg_temp
set statement_timeout='30s'
as $$
declare v_summary jsonb;
begin
 with source_rows as (
  select provider,received_at,1 observations,0 candles,0 trades,0 orderbooks,0 pools,0 authorities from market_data.observations
  union all select provider,fetched_at,0,1,0,0,0,0 from market_data.candles
  union all select provider,received_at,0,0,1,0,0,0 from market_data.trades
  union all select provider,received_at,0,0,0,1,0,0 from market_data.orderbooks
  union all select provider,received_at,0,0,0,0,1,0 from market_data.pool_snapshots
  union all select provider,received_at,0,0,0,0,0,1 from market_data.token_authorities
 ),
 providers as (
  select provider,max(received_at) finished_at,case when max(received_at)>now()-interval '10 minutes' then 'success' else 'stale' end status,
   sum(observations)::int observations_written,sum(candles)::int candles_written,sum(trades)::int trades_written,
   sum(orderbooks)::int orderbooks_written,sum(pools)::int pools_written,sum(authorities)::int authorities_written
  from source_rows group by provider
 ),
 collector_runs as (
  select id,provider,started_at,finished_at,status,observations_written,candles_written,orderbooks_written,pools_written,authorities_written,error,metadata
  from market_data.provider_runs order by started_at desc limit 10
 ),
 latest_quotes as (
  select distinct on(instrument_key,provider,provider_endpoint) instrument_key,provider,provider_endpoint,source_url,market_type,observation_type,event_at,received_at,delay_status,observed_lag_ms,bid,ask,last_price,price,mark_price,index_price,funding_rate,open_interest,basis,volume_24h,liquidity_usd,quote_asset
  from market_data.observations where observation_type in ('quote','ticker','mark_price','pool_market','open_interest','funding_rate','liquidation')
  order by instrument_key,provider,provider_endpoint,received_at desc,id desc
 ),
 coverage as (
  select instrument_key,provider,market_type,timeframe,count(*) candle_count,min(open_at) earliest,max(open_at) latest
  from market_data.candles group by instrument_key,provider,market_type,timeframe
 ),
 trade_coverage as (
  select provider,instrument_key,count(*) trades,min(event_at) earliest,max(event_at) latest
  from market_data.trades group by provider,instrument_key
 ),
 counts as (
  select (select count(*) from market_data.observations) observations,
   (select count(*) from market_data.candles) candles,(select count(*) from market_data.trades) trades,
   (select count(*) from market_data.orderbooks) orderbooks,(select count(*) from market_data.pool_snapshots) pool_snapshots,
   (select count(*) from market_data.token_authorities) authority_snapshots,
   (select count(*) from market_data.observations where observation_type='liquidation') liquidation_observations,
   (select count(*) from market_data.candle_outcomes) candle_outcome_samples,
   (select count(*) from market_data.candle_outcomes where fully_labeled) candle_outcome_fully_labeled,
   (select count(*) from market_data.backfill_cursors where not completed) backfill_pending,
   (select count(*) from market_data.backfill_cursors where completed) backfill_completed
 )
 select jsonb_build_object('generated_at',now(),'counts',(select to_jsonb(counts) from counts),
  'providers',coalesce((select jsonb_agg(to_jsonb(providers) order by provider) from providers),'[]'::jsonb),
  'collector_runs',coalesce((select jsonb_agg(to_jsonb(collector_runs) order by started_at desc) from collector_runs),'[]'::jsonb),
  'latest_quotes',coalesce((select jsonb_agg(to_jsonb(latest_quotes) order by instrument_key,provider,provider_endpoint) from latest_quotes),'[]'::jsonb),
  'candle_coverage',coalesce((select jsonb_agg(to_jsonb(coverage) order by instrument_key,timeframe) from coverage),'[]'::jsonb),
  'trade_coverage',coalesce((select jsonb_agg(to_jsonb(trade_coverage) order by provider,instrument_key) from trade_coverage),'[]'::jsonb),
  'policy',jsonb_build_object('synthetic_data',false,'interpolation',false,'missing_observations','preserved_as_gaps',
   'outcome_method','Observed candles only; hourly labels require exact continuous bars; daily horizons count observed sessions.',
   'delay_policy','Provider disclosure or explicit unknown; exchange event timestamps retained separately from retrieval time; never promote unknown to live.'))
 into v_summary from providers,counts;
 insert into market_data.summary_cache(cache_key,summary,updated_at)
 values('market_data',v_summary,now())
 on conflict(cache_key) do update set summary=excluded.summary,updated_at=now();
 return v_summary;
end $$;

create or replace function public.mc_market_data_summary()
returns jsonb language sql security definer
set search_path=market_data,public,pg_temp
as $$
 select coalesce((select summary||jsonb_build_object('cache_updated_at',updated_at)
  from market_data.summary_cache where cache_key='market_data'),
  jsonb_build_object('status','warming','policy',jsonb_build_object('synthetic_data',false,'interpolation',false)));
$$;
revoke all on function public.mc_refresh_market_data_summary_cache() from public,anon,authenticated;
revoke all on function public.mc_market_data_summary() from public,anon,authenticated;
grant execute on function public.mc_refresh_market_data_summary_cache() to service_role;
grant execute on function public.mc_market_data_summary() to service_role;
