create schema if not exists market_data;
create table if not exists market_data.instruments (
 instrument_key text primary key,asset_class text not null,base_asset text,quote_asset text,canonical_name text not null,
 exchange text,exchange_symbol text,contract_type text,metadata jsonb not null default '{}'::jsonb,updated_at timestamptz not null default now()
);
create table if not exists market_data.observations (
 id bigint generated always as identity primary key,provider text not null,provider_endpoint text not null,source_url text not null,
 instrument_key text not null,market_type text not null,
 observation_type text not null check(observation_type in ('ticker','quote','orderbook_summary','funding_rate','open_interest','basis','mark_price','index_price','liquidation','pool_market','token_metadata','authority')),
 event_at timestamptz,received_at timestamptz not null default now(),provider_event_at timestamptz,
 delay_status text not null check(delay_status in ('provider_realtime_claim','exchange_timestamped','delayed','delayed_or_unknown','unknown')),
 observed_lag_ms bigint,bid numeric,ask numeric,last_price numeric,price numeric,mark_price numeric,index_price numeric,funding_rate numeric,open_interest numeric,basis numeric,volume_24h numeric,liquidity_usd numeric,
 raw jsonb not null,payload_sha256 text not null,unique(provider,provider_endpoint,instrument_key,observation_type,payload_sha256),
 check(bid is null or bid>=0),check(ask is null or ask>=0),check(bid is null or ask is null or bid<=ask)
);
create index if not exists market_observations_instrument_time_idx on market_data.observations(instrument_key,event_at desc);
create index if not exists market_observations_provider_time_idx on market_data.observations(provider,received_at desc);
create table if not exists market_data.candles (
 id bigint generated always as identity primary key,provider text not null,source_url text not null,instrument_key text not null,venue text,market_type text not null,timeframe text not null,
 open_at timestamptz not null,close_at timestamptz,open numeric not null,high numeric not null,low numeric not null,close numeric not null,volume numeric not null,quote_volume numeric,trade_count bigint,
 is_observed boolean not null default true check(is_observed=true),delay_status text not null check(delay_status in ('provider_realtime_claim','exchange_timestamped','delayed','delayed_or_unknown','unknown')),
 raw jsonb not null,fetched_at timestamptz not null default now(),unique(provider,instrument_key,timeframe,open_at),
 check(high>=greatest(open,close,low)),check(low<=least(open,close,high)),check(volume>=0)
);
create index if not exists market_candles_instrument_time_idx on market_data.candles(instrument_key,timeframe,open_at desc);
create table if not exists market_data.orderbooks (
 id bigint generated always as identity primary key,provider text not null,source_url text not null,instrument_key text not null,market_type text not null,
 observed_at timestamptz,received_at timestamptz not null default now(),update_id text,bids jsonb not null,asks jsonb not null,best_bid numeric,best_ask numeric,bid_depth_quote numeric,ask_depth_quote numeric,
 delay_status text not null check(delay_status in ('provider_realtime_claim','exchange_timestamped','delayed','delayed_or_unknown','unknown')),
 raw jsonb not null,payload_sha256 text not null,unique(provider,instrument_key,payload_sha256)
);
create index if not exists market_orderbooks_instrument_time_idx on market_data.orderbooks(instrument_key,received_at desc);
create table if not exists market_data.pool_snapshots (
 id bigint generated always as identity primary key,provider text not null,source_url text not null,chain text not null,venue text,pool_address text not null,base_mint text,quote_mint text,
 observed_at timestamptz,received_at timestamptz not null default now(),price_usd numeric,liquidity_usd numeric,base_reserve numeric,quote_reserve numeric,volume_24h_usd numeric,buys_24h bigint,sells_24h bigint,reserve_source text,
 raw jsonb not null,payload_sha256 text not null,unique(provider,pool_address,payload_sha256)
);
create index if not exists market_pool_snapshots_pool_time_idx on market_data.pool_snapshots(pool_address,received_at desc);
create table if not exists market_data.token_authorities (
 id bigint generated always as identity primary key,chain text not null,mint_address text not null,token_program text,decimals integer,supply_raw numeric,mint_authority text,freeze_authority text,is_initialized boolean,
 provider text not null,source_url text not null,observed_at timestamptz not null,received_at timestamptz not null default now(),raw jsonb not null,payload_sha256 text not null,
 unique(chain,mint_address,provider,payload_sha256)
);
create index if not exists market_token_authority_mint_time_idx on market_data.token_authorities(chain,mint_address,observed_at desc);
create table if not exists market_data.provider_runs (
 id bigint generated always as identity primary key,provider text not null,started_at timestamptz not null,finished_at timestamptz not null default now(),
 status text not null check(status in ('success','partial','rate_limited','error')),observations_written integer not null default 0,candles_written integer not null default 0,
 orderbooks_written integer not null default 0,pools_written integer not null default 0,authorities_written integer not null default 0,error text,metadata jsonb not null default '{}'::jsonb
);
create index if not exists market_provider_runs_idx on market_data.provider_runs(provider,started_at desc);
create or replace function public.mc_market_data_ingest(p_observations jsonb default '[]'::jsonb,p_candles jsonb default '[]'::jsonb,p_orderbooks jsonb default '[]'::jsonb,p_pool_snapshots jsonb default '[]'::jsonb,p_token_authorities jsonb default '[]'::jsonb,p_run jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=market_data,public,pg_temp as $$
declare n_obs int:=0;n_candles int:=0;n_books int:=0;n_pools int:=0;n_auth int:=0;
begin
 insert into market_data.observations(provider,provider_endpoint,source_url,instrument_key,market_type,observation_type,event_at,provider_event_at,delay_status,observed_lag_ms,bid,ask,last_price,price,mark_price,index_price,funding_rate,open_interest,basis,volume_24h,liquidity_usd,raw,payload_sha256)
 select x.provider,x.provider_endpoint,x.source_url,x.instrument_key,x.market_type,x.observation_type,x.event_at,x.provider_event_at,x.delay_status,x.observed_lag_ms,x.bid,x.ask,x.last_price,x.price,x.mark_price,x.index_price,x.funding_rate,x.open_interest,x.basis,x.volume_24h,x.liquidity_usd,x.raw,x.payload_sha256
 from jsonb_to_recordset(coalesce(p_observations,'[]'::jsonb)) x(provider text,provider_endpoint text,source_url text,instrument_key text,market_type text,observation_type text,event_at timestamptz,provider_event_at timestamptz,delay_status text,observed_lag_ms bigint,bid numeric,ask numeric,last_price numeric,price numeric,mark_price numeric,index_price numeric,funding_rate numeric,open_interest numeric,basis numeric,volume_24h numeric,liquidity_usd numeric,raw jsonb,payload_sha256 text)
 on conflict do nothing;get diagnostics n_obs=row_count;
 insert into market_data.candles(provider,source_url,instrument_key,venue,market_type,timeframe,open_at,close_at,open,high,low,close,volume,quote_volume,trade_count,delay_status,raw)
 select x.provider,x.source_url,x.instrument_key,x.venue,x.market_type,x.timeframe,x.open_at,x.close_at,x.open,x.high,x.low,x.close,x.volume,x.quote_volume,x.trade_count,x.delay_status,x.raw
 from jsonb_to_recordset(coalesce(p_candles,'[]'::jsonb)) x(provider text,source_url text,instrument_key text,venue text,market_type text,timeframe text,open_at timestamptz,close_at timestamptz,open numeric,high numeric,low numeric,close numeric,volume numeric,quote_volume numeric,trade_count bigint,delay_status text,raw jsonb)
 on conflict(provider,instrument_key,timeframe,open_at) do update set close_at=excluded.close_at,open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,volume=excluded.volume,quote_volume=excluded.quote_volume,trade_count=excluded.trade_count,raw=excluded.raw,fetched_at=now();get diagnostics n_candles=row_count;
 insert into market_data.orderbooks(provider,source_url,instrument_key,market_type,observed_at,update_id,bids,asks,best_bid,best_ask,bid_depth_quote,ask_depth_quote,delay_status,raw,payload_sha256)
 select x.provider,x.source_url,x.instrument_key,x.market_type,x.observed_at,x.update_id,x.bids,x.asks,x.best_bid,x.best_ask,x.bid_depth_quote,x.ask_depth_quote,x.delay_status,x.raw,x.payload_sha256
 from jsonb_to_recordset(coalesce(p_orderbooks,'[]'::jsonb)) x(provider text,source_url text,instrument_key text,market_type text,observed_at timestamptz,update_id text,bids jsonb,asks jsonb,best_bid numeric,best_ask numeric,bid_depth_quote numeric,ask_depth_quote numeric,delay_status text,raw jsonb,payload_sha256 text)
 on conflict do nothing;get diagnostics n_books=row_count;
 insert into market_data.pool_snapshots(provider,source_url,chain,venue,pool_address,base_mint,quote_mint,observed_at,price_usd,liquidity_usd,base_reserve,quote_reserve,volume_24h_usd,buys_24h,sells_24h,reserve_source,raw,payload_sha256)
 select x.provider,x.source_url,x.chain,x.venue,x.pool_address,x.base_mint,x.quote_mint,x.observed_at,x.price_usd,x.liquidity_usd,x.base_reserve,x.quote_reserve,x.volume_24h_usd,x.buys_24h,x.sells_24h,x.reserve_source,x.raw,x.payload_sha256
 from jsonb_to_recordset(coalesce(p_pool_snapshots,'[]'::jsonb)) x(provider text,source_url text,chain text,venue text,pool_address text,base_mint text,quote_mint text,observed_at timestamptz,price_usd numeric,liquidity_usd numeric,base_reserve numeric,quote_reserve numeric,volume_24h_usd numeric,buys_24h bigint,sells_24h bigint,reserve_source text,raw jsonb,payload_sha256 text)
 on conflict do nothing;get diagnostics n_pools=row_count;
 insert into market_data.token_authorities(chain,mint_address,token_program,decimals,supply_raw,mint_authority,freeze_authority,is_initialized,provider,source_url,observed_at,raw,payload_sha256)
 select x.chain,x.mint_address,x.token_program,x.decimals,x.supply_raw,x.mint_authority,x.freeze_authority,x.is_initialized,x.provider,x.source_url,x.observed_at,x.raw,x.payload_sha256
 from jsonb_to_recordset(coalesce(p_token_authorities,'[]'::jsonb)) x(chain text,mint_address text,token_program text,decimals int,supply_raw numeric,mint_authority text,freeze_authority text,is_initialized boolean,provider text,source_url text,observed_at timestamptz,raw jsonb,payload_sha256 text)
 on conflict do nothing;get diagnostics n_auth=row_count;
 insert into market_data.provider_runs(provider,started_at,finished_at,status,observations_written,candles_written,orderbooks_written,pools_written,authorities_written,error,metadata)
 values(coalesce(p_run->>'provider','unknown'),coalesce((p_run->>'started_at')::timestamptz,now()),now(),coalesce(p_run->>'status','success'),n_obs,n_candles,n_books,n_pools,n_auth,p_run->>'error',coalesce(p_run->'metadata','{}'::jsonb));
 return jsonb_build_object('observations',n_obs,'candles',n_candles,'orderbooks',n_books,'pools',n_pools,'authorities',n_auth);
end $$;
revoke all on function public.mc_market_data_ingest(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.mc_market_data_ingest(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb) to service_role;
alter table market_data.instruments enable row level security;
alter table market_data.observations enable row level security;
alter table market_data.candles enable row level security;
alter table market_data.orderbooks enable row level security;
alter table market_data.pool_snapshots enable row level security;
alter table market_data.token_authorities enable row level security;
alter table market_data.provider_runs enable row level security;