create table if not exists market_data.trades (
 id bigint generated always as identity primary key,
 provider text not null,source_url text not null,instrument_key text not null,market_type text not null,
 trade_id text not null,event_at timestamptz,side text,price numeric not null,quantity numeric not null,quote_quantity numeric,
 raw jsonb not null,payload_sha256 text not null,received_at timestamptz not null default now(),
 unique(provider,instrument_key,trade_id),check(price>0),check(quantity>=0)
);
create index if not exists market_trades_instrument_time_idx on market_data.trades(instrument_key,event_at desc);
alter table market_data.trades enable row level security;
create or replace function public.mc_crypto_com_ingest_details(p_candles jsonb default '[]'::jsonb,p_orderbooks jsonb default '[]'::jsonb,p_trades jsonb default '[]'::jsonb,p_run jsonb default '{}'::jsonb)
returns jsonb language plpgsql set search_path='' as $func$
declare nc int:=0;nb int:=0;nt int:=0;
begin
 insert into market_data.candles(provider,source_url,instrument_key,venue,market_type,timeframe,open_at,close_at,open,high,low,close,volume,quote_volume,trade_count,delay_status,raw)
 select x.provider,x.source_url,x.instrument_key,x.venue,x.market_type,x.timeframe,x.open_at,x.close_at,x.open,x.high,x.low,x.close,x.volume,x.quote_volume,x.trade_count,x.delay_status,x.raw
 from jsonb_to_recordset(coalesce(p_candles,'[]'::jsonb)) x(provider text,source_url text,instrument_key text,venue text,market_type text,timeframe text,open_at timestamptz,close_at timestamptz,open numeric,high numeric,low numeric,close numeric,volume numeric,quote_volume numeric,trade_count bigint,delay_status text,raw jsonb)
 on conflict(provider,instrument_key,timeframe,open_at) do update set high=excluded.high,low=excluded.low,close=excluded.close,volume=excluded.volume,raw=excluded.raw,fetched_at=now();
 get diagnostics nc=row_count;
 insert into market_data.orderbooks(provider,source_url,instrument_key,market_type,observed_at,update_id,bids,asks,best_bid,best_ask,bid_depth_quote,ask_depth_quote,delay_status,raw,payload_sha256)
 select x.provider,x.source_url,x.instrument_key,x.market_type,x.observed_at,x.update_id,x.bids,x.asks,x.best_bid,x.best_ask,x.bid_depth_quote,x.ask_depth_quote,x.delay_status,x.raw,x.payload_sha256
 from jsonb_to_recordset(coalesce(p_orderbooks,'[]'::jsonb)) x(provider text,source_url text,instrument_key text,market_type text,observed_at timestamptz,update_id text,bids jsonb,asks jsonb,best_bid numeric,best_ask numeric,bid_depth_quote numeric,ask_depth_quote numeric,delay_status text,raw jsonb,payload_sha256 text)
 on conflict do nothing;
 get diagnostics nb=row_count;
 insert into market_data.trades(provider,source_url,instrument_key,market_type,trade_id,event_at,side,price,quantity,quote_quantity,raw,payload_sha256)
 select x.provider,x.source_url,x.instrument_key,x.market_type,x.trade_id,x.event_at,x.side,x.price,x.quantity,x.quote_quantity,x.raw,x.payload_sha256
 from jsonb_to_recordset(coalesce(p_trades,'[]'::jsonb)) x(provider text,source_url text,instrument_key text,market_type text,trade_id text,event_at timestamptz,side text,price numeric,quantity numeric,quote_quantity numeric,raw jsonb,payload_sha256 text)
 where x.price>0 and x.quantity>=0
 on conflict(provider,instrument_key,trade_id) do nothing;
 get diagnostics nt=row_count;
 insert into market_data.provider_runs(provider,started_at,finished_at,status,candles_written,orderbooks_written,error,metadata)
 values('Crypto.com Exchange',coalesce((p_run->>'started_at')::timestamptz,now()),now(),coalesce(p_run->>'status','success'),nc,nb,null,coalesce(p_run->'metadata','{}'::jsonb));
 return jsonb_build_object('candles',nc,'orderbooks',nb,'trades',nt);
end $func$;
revoke all on function public.mc_crypto_com_ingest_details(jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.mc_crypto_com_ingest_details(jsonb,jsonb,jsonb,jsonb) to service_role;

grant usage on schema market_data to service_role;
grant insert,update on market_data.candles to service_role;
grant insert on market_data.orderbooks,market_data.trades,market_data.provider_runs to service_role;
grant usage,select on all sequences in schema market_data to service_role;
