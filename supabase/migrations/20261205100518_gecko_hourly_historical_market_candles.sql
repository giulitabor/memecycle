-- Durable, rate-limited hourly OHLCV history ingestion from GeckoTerminal's public API.
create table if not exists trench_intelligence.historical_pool_backfill (
  pool_address text primary key,token_mint text not null,dex_id text not null,
  timeframe text not null default 'hour' check(timeframe='hour'),
  next_before_timestamp bigint,completed boolean not null default false,
  attempts integer not null default 0,candles_saved integer not null default 0,
  last_error text,updated_at timestamptz not null default now()
);
create table if not exists trench_intelligence.historical_pool_candles (
  pool_address text not null,token_mint text not null,dex_id text not null,
  timeframe text not null default 'hour' check(timeframe='hour'),
  bucket_at timestamptz not null,open numeric,high numeric,low numeric,close numeric,volume numeric,
  source text not null default 'geckoterminal_public_api',fetched_at timestamptz not null default now(),
  primary key(pool_address,timeframe,bucket_at),
  check(open is null or open>0),check(high is null or high>0),check(low is null or low>0),
  check(close is null or close>0),check(volume is null or volume>=0)
);
create index if not exists historical_pool_candles_token_time_idx on trench_intelligence.historical_pool_candles(token_mint,bucket_at);
create index if not exists historical_pool_backfill_pending_idx on trench_intelligence.historical_pool_backfill(completed,updated_at);
create index if not exists decoded_trades_token_time_idx on trench_intelligence.decoded_trades(token_mint,block_time,slot) include(price_sol,side,trader,amount_sol);
alter table trench_intelligence.historical_pool_backfill enable row level security;
alter table trench_intelligence.historical_pool_candles enable row level security;
revoke all on trench_intelligence.historical_pool_backfill from public,anon,authenticated;
revoke all on trench_intelligence.historical_pool_candles from public,anon,authenticated;
grant select,insert,update,delete on trench_intelligence.historical_pool_backfill to service_role;
grant select,insert,update,delete on trench_intelligence.historical_pool_candles to service_role;

insert into trench_intelligence.historical_pool_backfill(pool_address,token_mint,dex_id)
select pair_address,mint,dex_id from public.mc_token_pairs
where pair_address is not null and mint is not null and dex_id in ('pumpswap','meteora','meteoradbc','raydium','geckoterminal')
on conflict(pool_address) do update set token_mint=excluded.token_mint,dex_id=excluded.dex_id;
insert into trench_intelligence.historical_pool_backfill(pool_address,token_mint,dex_id)
select distinct pool,token_mint,'pumpswap' from trench_intelligence.decoded_trades
where pool is not null and token_mint is not null and venue='pumpswap'
on conflict(pool_address) do nothing;

create or replace function public.trench_worker_get_market_history_queue(p_limit integer default 5)
returns table(pool_address text,token_mint text,dex_id text,next_before_timestamp bigint)
language sql security invoker set search_path=trench_intelligence,public,pg_temp
as $$
  select q.pool_address,q.token_mint,q.dex_id,q.next_before_timestamp
  from trench_intelligence.historical_pool_backfill q
  where not q.completed and (q.last_error is null or q.updated_at<now()-interval '10 minutes')
  order by q.attempts asc,q.updated_at asc limit greatest(1,least(coalesce(p_limit,5),10));
$$;
revoke all on function public.trench_worker_get_market_history_queue(integer) from public,anon,authenticated;
grant execute on function public.trench_worker_get_market_history_queue(integer) to service_role;

create or replace function public.trench_worker_save_market_history(
  p_pool_address text,p_token_mint text,p_dex_id text,p_candles jsonb,
  p_oldest_timestamp bigint,p_target_start_timestamp bigint,p_error text default null
) returns jsonb language plpgsql security invoker
set search_path=trench_intelligence,public,pg_temp
as $$
declare v_saved integer:=0;v_n integer:=coalesce(jsonb_array_length(p_candles),0);v_complete boolean;
begin
  if p_error is null and v_n>0 then
    insert into trench_intelligence.historical_pool_candles
      (pool_address,token_mint,dex_id,timeframe,bucket_at,open,high,low,close,volume,source)
    select p_pool_address,p_token_mint,p_dex_id,'hour',to_timestamp((c->>0)::bigint),
      nullif(c->>1,'')::numeric,nullif(c->>2,'')::numeric,nullif(c->>3,'')::numeric,
      nullif(c->>4,'')::numeric,nullif(c->>5,'')::numeric,'geckoterminal_public_api'
    from jsonb_array_elements(p_candles) c
    where jsonb_typeof(c)='array' and jsonb_array_length(c)>=6 and (c->>0)~'^[0-9]+$'
    on conflict(pool_address,timeframe,bucket_at) do update set token_mint=excluded.token_mint,
      dex_id=excluded.dex_id,open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,
      volume=excluded.volume,source=excluded.source,fetched_at=now();
    get diagnostics v_saved=row_count;
  end if;
  v_complete:=p_error is null and (v_n=0 or p_oldest_timestamp is null or p_oldest_timestamp<=p_target_start_timestamp or v_n<1000);
  update trench_intelligence.historical_pool_backfill set attempts=attempts+1,candles_saved=candles_saved+v_saved,
    next_before_timestamp=case when p_error is null and p_oldest_timestamp is not null and p_oldest_timestamp>p_target_start_timestamp then p_oldest_timestamp-1 else next_before_timestamp end,
    completed=case when p_error is null then v_complete else false end,last_error=p_error,updated_at=now()
    where pool_address=p_pool_address;
  return jsonb_build_object('saved',v_saved,'received',v_n,'completed',v_complete,'error',p_error);
end $$;
revoke all on function public.trench_worker_save_market_history(text,text,text,jsonb,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.trench_worker_save_market_history(text,text,text,jsonb,bigint,bigint,text) to service_role;
