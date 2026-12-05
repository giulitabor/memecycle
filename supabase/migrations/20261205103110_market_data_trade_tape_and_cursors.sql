create table if not exists market_data.trades (
 id bigint generated always as identity primary key,provider text not null,chain text,venue text,instrument_key text not null,trade_id text not null,signature text,event_index integer,pool_address text,base_mint text,quote_mint text,
 side text not null check(side in ('buy','sell','unknown')),event_at timestamptz,slot bigint,price numeric,base_quantity numeric,quote_quantity numeric,quote_asset text,buyer_is_maker boolean,source_url text not null,raw jsonb not null,payload_sha256 text not null,received_at timestamptz not null default now(),unique(provider,instrument_key,trade_id)
);
create index if not exists market_trades_instrument_time_idx on market_data.trades(instrument_key,event_at desc);
create index if not exists market_trades_pool_time_idx on market_data.trades(pool_address,event_at desc);
create table if not exists market_data.trade_cursors(provider text not null,instrument_key text not null,exchange_symbol text not null,next_from_id bigint,bootstrapped boolean not null default false,last_fetched_at timestamptz,last_error text,updated_at timestamptz not null default now(),primary key(provider,instrument_key));
insert into market_data.trade_cursors(provider,instrument_key,exchange_symbol) select 'binance_spot_aggTrades','binance:spot:'||s,s from unnest(array['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT']) s on conflict do nothing;
create or replace function public.mc_market_data_claim_trade_cursors(p_limit integer default 5) returns table(provider text,instrument_key text,exchange_symbol text,next_from_id bigint,bootstrapped boolean) language sql security definer set search_path=market_data,public,pg_temp as $$
 select c.provider,c.instrument_key,c.exchange_symbol,c.next_from_id,c.bootstrapped from market_data.trade_cursors c where c.last_fetched_at is null or c.last_fetched_at<now()-interval '4 minutes' order by c.last_fetched_at nulls first,c.instrument_key limit greatest(1,least(coalesce(p_limit,5),5));
$$;
create or replace function public.mc_market_data_advance_trade_cursor(p_instrument_key text,p_next_from_id bigint,p_bootstrapped boolean,p_error text default null) returns boolean language plpgsql security definer set search_path=market_data,public,pg_temp as $$
declare ok boolean;begin update market_data.trade_cursors set next_from_id=p_next_from_id,bootstrapped=p_bootstrapped,last_fetched_at=now(),last_error=p_error,updated_at=now() where instrument_key=p_instrument_key returning true into ok;return coalesce(ok,false);end $$;
create or replace function public.mc_market_data_ingest_trades(p_trades jsonb default '[]'::jsonb) returns integer language plpgsql security definer set search_path=market_data,public,pg_temp as $$
declare n int;begin
 insert into market_data.trades(provider,chain,venue,instrument_key,trade_id,signature,event_index,pool_address,base_mint,quote_mint,side,event_at,slot,price,base_quantity,quote_quantity,quote_asset,buyer_is_maker,source_url,raw,payload_sha256)
 select x.provider,x.chain,x.venue,x.instrument_key,x.trade_id,x.signature,x.event_index,x.pool_address,x.base_mint,x.quote_mint,x.side,x.event_at,x.slot,x.price,x.base_quantity,x.quote_quantity,x.quote_asset,x.buyer_is_maker,x.source_url,x.raw,x.payload_sha256
 from jsonb_to_recordset(coalesce(p_trades,'[]'::jsonb)) x(provider text,chain text,venue text,instrument_key text,trade_id text,signature text,event_index int,pool_address text,base_mint text,quote_mint text,side text,event_at timestamptz,slot bigint,price numeric,base_quantity numeric,quote_quantity numeric,quote_asset text,buyer_is_maker boolean,source_url text,raw jsonb,payload_sha256 text)
 on conflict(provider,instrument_key,trade_id) do nothing;get diagnostics n=row_count;return n;end $$;
revoke all on function public.mc_market_data_claim_trade_cursors(integer) from public,anon,authenticated;
revoke all on function public.mc_market_data_advance_trade_cursor(text,bigint,boolean,text) from public,anon,authenticated;
revoke all on function public.mc_market_data_ingest_trades(jsonb) from public,anon,authenticated;
grant execute on function public.mc_market_data_claim_trade_cursors(integer) to service_role;
grant execute on function public.mc_market_data_advance_trade_cursor(text,bigint,boolean,text) to service_role;
grant execute on function public.mc_market_data_ingest_trades(jsonb) to service_role;