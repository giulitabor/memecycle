-- Candle-based hourly outcome samples for historical Solana token pools.
create table if not exists trench_intelligence.historical_candle_outcome_samples (
  sample_key text primary key,pool_address text not null,token_mint text not null,dex_id text not null,
  entry_candle_at timestamptz not null,entry_at timestamptz not null,
  entry_price_usd numeric not null check(entry_price_usd>0),
  features jsonb not null default '{}'::jsonb,outcomes jsonb not null default '{}'::jsonb,
  fully_labeled boolean not null default false,data_version text not null default 'gecko-hourly-v1',
  computed_at timestamptz not null default now(),created_at timestamptz not null default now()
);
create index if not exists historical_candle_outcomes_token_entry_idx on trench_intelligence.historical_candle_outcome_samples(token_mint,entry_at);
create index if not exists historical_candle_outcomes_entry_at_idx on trench_intelligence.historical_candle_outcome_samples(entry_at desc);
alter table trench_intelligence.historical_candle_outcome_samples enable row level security;
revoke all on trench_intelligence.historical_candle_outcome_samples from public,anon,authenticated;
grant select,insert,update,delete on trench_intelligence.historical_candle_outcome_samples to service_role;

create or replace function public.trench_refresh_candle_outcomes_for_pool(p_pool_address text)
returns jsonb language plpgsql security invoker
set search_path=trench_intelligence,public,pg_temp
as $$
declare v_upserted integer:=0;v_total integer:=0;
begin
  with candles as (
    select c.* from trench_intelligence.historical_pool_candles c
    where c.pool_address=p_pool_address and c.timeframe='hour' and c.open>0 and c.high>0 and c.low>0 and c.close>0
  ),
  shaped as (
    select c.pool_address,c.token_mint,c.dex_id,c.bucket_at,c.bucket_at+interval '1 hour' entry_at,c.close entry_price_usd,
      jsonb_build_object(
        'current_return_pct',(c.close/c.open-1)*100,'current_range_pct',(c.high-c.low)/c.open*100,
        'current_volume_usd',coalesce(c.volume,0),'previous_6_observed_candles',coalesce(f6.n,0),
        'previous_6_observed_return_pct',case when f6.close_6>0 then (c.close/f6.close_6-1)*100 else null end,
        'previous_6_observed_volume_usd',coalesce(f6.volume_6,0),'previous_24_observed_candles',coalesce(f24.n,0),
        'previous_24_observed_return_pct',case when f24.close_24>0 then (c.close/f24.close_24-1)*100 else null end,
        'previous_24_observed_volume_usd',coalesce(f24.volume_24,0)
      ) features
    from candles c
    left join lateral (
      select count(*) n,(array_agg(x.close order by x.bucket_at desc))[6] close_6,coalesce(sum(x.volume),0) volume_6
      from (select d.close,d.volume,d.bucket_at from candles d where d.bucket_at<c.bucket_at order by d.bucket_at desc limit 6) x
    ) f6 on true
    left join lateral (
      select count(*) n,(array_agg(x.close order by x.bucket_at desc))[24] close_24,coalesce(sum(x.volume),0) volume_24
      from (select d.close,d.volume,d.bucket_at from candles d where d.bucket_at<c.bucket_at order by d.bucket_at desc limit 24) x
    ) f24 on true
  ),
  outcomes as (
    select s.pool_address,s.bucket_at,
      jsonb_object_agg(h.name,jsonb_build_object(
        'expected_hourly_candles',h.hours,'observed_hourly_candles',coalesce(p.n,0),
        'path_high_return_pct',case when p.path_high is not null then (p.path_high/s.entry_price_usd-1)*100 else null end,
        'path_low_return_pct',case when p.path_low is not null then (p.path_low/s.entry_price_usd-1)*100 else null end,
        'terminal_return_pct',case when p.n>=h.hours and p.terminal_close is not null then (p.terminal_close/s.entry_price_usd-1)*100 else null end,
        'label_status',case when now()<s.entry_at+make_interval(hours=>h.hours) then 'pending'
          when coalesce(p.n,0)>=h.hours then 'observed' else 'censored_incomplete_candle_coverage' end
      )) outcomes,
      bool_and(case when now()<s.entry_at+make_interval(hours=>h.hours) then false else coalesce(p.n,0)>=h.hours end) fully_labeled
    from shaped s cross join (values('1h',1),('6h',6),('24h',24),('7d',168)) h(name,hours)
    left join lateral (
      select count(*) n,max(d.high) path_high,min(d.low) path_low,
        (array_agg(d.close order by d.bucket_at desc))[1] terminal_close
      from trench_intelligence.historical_pool_candles d
      where d.pool_address=s.pool_address and d.timeframe='hour'
        and d.bucket_at>=s.bucket_at+interval '1 hour'
        and d.bucket_at<s.bucket_at+make_interval(hours=>(h.hours+1))
        and d.high>0 and d.low>0 and d.close>0
    ) p on true
    group by s.pool_address,s.bucket_at
  ),
  upserted as (
    insert into trench_intelligence.historical_candle_outcome_samples
      (sample_key,pool_address,token_mint,dex_id,entry_candle_at,entry_at,entry_price_usd,features,outcomes,fully_labeled,data_version,computed_at)
    select s.pool_address||':'||extract(epoch from s.bucket_at)::bigint::text,s.pool_address,s.token_mint,s.dex_id,
      s.bucket_at,s.entry_at,s.entry_price_usd,s.features,o.outcomes,o.fully_labeled,'gecko-hourly-v1',now()
    from shaped s join outcomes o using(pool_address,bucket_at)
    on conflict(sample_key) do update set token_mint=excluded.token_mint,dex_id=excluded.dex_id,
      entry_at=excluded.entry_at,entry_price_usd=excluded.entry_price_usd,features=excluded.features,
      outcomes=excluded.outcomes,fully_labeled=excluded.fully_labeled,data_version=excluded.data_version,computed_at=now()
    returning 1
  )
  select count(*) into v_upserted from upserted;
  select count(*) into v_total from trench_intelligence.historical_candle_outcome_samples;
  return jsonb_build_object('pool_address',p_pool_address,'upserted',v_upserted,'total_samples',v_total,
    'data_version','gecko-hourly-v1','horizons',jsonb_build_array('1h','6h','24h','7d'),
    'price_basis','GeckoTerminal USD OHLCV; sample entry is the close of the observed hourly candle',
    'censoring','Incomplete hourly paths are retained as censored; no zero-return or price carry-forward imputation.');
end $$;
revoke all on function public.trench_refresh_candle_outcomes_for_pool(text) from public,anon,authenticated;
grant execute on function public.trench_refresh_candle_outcomes_for_pool(text) to service_role;

create or replace function public.trench_worker_save_market_history(
  p_pool_address text,p_token_mint text,p_dex_id text,p_candles jsonb,
  p_oldest_timestamp bigint,p_target_start_timestamp bigint,p_error text default null
) returns jsonb language plpgsql security invoker
set search_path=trench_intelligence,public,pg_temp
as $$
declare v_saved integer:=0;v_n integer:=coalesce(jsonb_array_length(p_candles),0);v_complete boolean;v_outcomes jsonb;
begin
  if p_error is null and v_n>0 then
    insert into trench_intelligence.historical_pool_candles
      (pool_address,token_mint,dex_id,timeframe,bucket_at,open,high,low,close,volume,source)
    select p_pool_address,p_token_mint,p_dex_id,'hour',to_timestamp((c->>0)::bigint),
      nullif(c->>1,'')::numeric,nullif(c->>2,'')::numeric,nullif(c->>3,'')::numeric,
      nullif(c->>4,'')::numeric,nullif(c->>5,'')::numeric,'geckoterminal_public_api'
    from jsonb_array_elements(p_candles) c
    where jsonb_typeof(c)='array' and jsonb_array_length(c)>=6 and (c->>0)~'^[0-9]+$'
    on conflict(pool_address,timeframe,bucket_at) do update set token_mint=excluded.token_mint,dex_id=excluded.dex_id,
      open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,volume=excluded.volume,
      source=excluded.source,fetched_at=now();
    get diagnostics v_saved=row_count;
    v_outcomes:=public.trench_refresh_candle_outcomes_for_pool(p_pool_address);
  end if;
  v_complete:=p_error is null and (v_n=0 or p_oldest_timestamp is null or p_oldest_timestamp<=p_target_start_timestamp or v_n<1000);
  update trench_intelligence.historical_pool_backfill set attempts=attempts+1,candles_saved=candles_saved+v_saved,
    next_before_timestamp=case when p_error is null and p_oldest_timestamp is not null and p_oldest_timestamp>p_target_start_timestamp then p_oldest_timestamp-1 else next_before_timestamp end,
    completed=case when p_error is null then v_complete else false end,last_error=p_error,updated_at=now()
    where pool_address=p_pool_address;
  return jsonb_build_object('saved',v_saved,'received',v_n,'completed',v_complete,'error',p_error,'outcomes',v_outcomes);
end $$;
revoke all on function public.trench_worker_save_market_history(text,text,text,jsonb,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.trench_worker_save_market_history(text,text,text,jsonb,bigint,bigint,text) to service_role;
