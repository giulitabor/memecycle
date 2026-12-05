create table if not exists market_data.candle_outcomes (
 sample_key text primary key,provider text not null,instrument_key text not null,market_type text not null,timeframe text not null,
 entry_at timestamptz not null,entry_price numeric not null,features jsonb not null,outcomes jsonb not null,fully_labeled boolean not null default false,updated_at timestamptz not null default now()
);
create index if not exists market_candle_outcomes_instrument_time_idx on market_data.candle_outcomes(instrument_key,timeframe,entry_at desc);
create or replace function public.mc_market_data_refresh_outcomes()
returns jsonb language plpgsql security definer set search_path=market_data,public,pg_temp set statement_timeout='30s' as $
declare n int:=0;total int:=0;labelled int:=0;
begin
 with ordered as (
  select c.*,lag(close,1) over w prev1,lag(close,5) over w prev5,lag(close,6) over w prev6,lag(close,20) over w prev20,lag(close,24) over w prev24,
   lead(open_at,1) over w o1,lead(open_at,5) over w o5,lead(open_at,6) over w o6,lead(open_at,20) over w o20,lead(open_at,24) over w o24,lead(open_at,168) over w o168,
   lead(close,1) over w c1,lead(close,5) over w c5,lead(close,6) over w c6,lead(close,20) over w c20,lead(close,24) over w c24,lead(close,168) over w c168,
   max(high) over w1 h1,min(low) over w1 l1,max(high) over w5 h5,min(low) over w5 l5,max(high) over w6 h6,min(low) over w6 l6,
   max(high) over w20 h20,min(low) over w20 l20,max(high) over w24 h24,min(low) over w24 l24,max(high) over w168 h168,min(low) over w168 l168,
   avg(volume) over wprev vol_avg_prev
  from market_data.candles c
  window w as(partition by provider,instrument_key,timeframe order by open_at),
   w1 as(partition by provider,instrument_key,timeframe order by open_at rows between 1 following and 1 following),
   w5 as(partition by provider,instrument_key,timeframe order by open_at rows between 1 following and 5 following),
   w6 as(partition by provider,instrument_key,timeframe order by open_at rows between 1 following and 6 following),
   w20 as(partition by provider,instrument_key,timeframe order by open_at rows between 1 following and 20 following),
   w24 as(partition by provider,instrument_key,timeframe order by open_at rows between 1 following and 24 following),
   w168 as(partition by provider,instrument_key,timeframe order by open_at rows between 1 following and 168 following),
   wprev as(partition by provider,instrument_key,timeframe order by open_at rows between 24 preceding and 1 preceding)
 ),
 samples as (
  select *,
   case when timeframe='1h' then jsonb_build_object(
    '1h',case when o1=open_at+interval '1 hour' then jsonb_build_object('label_status','observed','bars_forward',1,'target_open_at',o1,'target_close',c1,'return_pct',(c1/close-1)*100,'max_favorable_excursion_pct',(h1/close-1)*100,'max_adverse_excursion_pct',(l1/close-1)*100) when now()>=open_at+interval '2 hours' then jsonb_build_object('label_status','censored_missing_candle','bars_forward',1) else jsonb_build_object('label_status','pending') end,
    '6h',case when o6=open_at+interval '6 hours' then jsonb_build_object('label_status','observed','bars_forward',6,'target_open_at',o6,'target_close',c6,'return_pct',(c6/close-1)*100,'max_favorable_excursion_pct',(h6/close-1)*100,'max_adverse_excursion_pct',(l6/close-1)*100) when now()>=open_at+interval '7 hours' then jsonb_build_object('label_status','censored_missing_candle','bars_forward',6) else jsonb_build_object('label_status','pending') end,
    '24h',case when o24=open_at+interval '24 hours' then jsonb_build_object('label_status','observed','bars_forward',24,'target_open_at',o24,'target_close',c24,'return_pct',(c24/close-1)*100,'max_favorable_excursion_pct',(h24/close-1)*100,'max_adverse_excursion_pct',(l24/close-1)*100) when now()>=open_at+interval '25 hours' then jsonb_build_object('label_status','censored_missing_candle','bars_forward',24) else jsonb_build_object('label_status','pending') end,
    '7d',case when o168=open_at+interval '168 hours' then jsonb_build_object('label_status','observed','bars_forward',168,'target_open_at',o168,'target_close',c168,'return_pct',(c168/close-1)*100,'max_favorable_excursion_pct',(h168/close-1)*100,'max_adverse_excursion_pct',(l168/close-1)*100) when now()>=open_at+interval '169 hours' then jsonb_build_object('label_status','censored_missing_candle','bars_forward',168) else jsonb_build_object('label_status','pending') end)
   when timeframe='1d' then jsonb_build_object(
    '1d',case when o1 is not null then jsonb_build_object('label_status','observed','bars_forward',1,'target_open_at',o1,'target_close',c1,'return_pct',(c1/close-1)*100,'max_favorable_excursion_pct',(h1/close-1)*100,'max_adverse_excursion_pct',(l1/close-1)*100) else jsonb_build_object('label_status','pending') end,
    '5d',case when o5 is not null then jsonb_build_object('label_status','observed','bars_forward',5,'target_open_at',o5,'target_close',c5,'return_pct',(c5/close-1)*100,'max_favorable_excursion_pct',(h5/close-1)*100,'max_adverse_excursion_pct',(l5/close-1)*100) else jsonb_build_object('label_status','pending') end,
    '20d',case when o20 is not null then jsonb_build_object('label_status','observed','bars_forward',20,'target_open_at',o20,'target_close',c20,'return_pct',(c20/close-1)*100,'max_favorable_excursion_pct',(h20/close-1)*100,'max_adverse_excursion_pct',(l20/close-1)*100) else jsonb_build_object('label_status','pending') end)
   else '{}'::jsonb end outcomes,
   jsonb_build_object('previous_1bar_return_pct',case when prev1 is not null and prev1<>0 then (close/prev1-1)*100 end,
    'previous_5bar_return_pct',case when prev5 is not null and prev5<>0 then (close/prev5-1)*100 end,
    'previous_6bar_return_pct',case when prev6 is not null and prev6<>0 then (close/prev6-1)*100 end,
    'previous_20bar_return_pct',case when prev20 is not null and prev20<>0 then (close/prev20-1)*100 end,
    'previous_24bar_return_pct',case when prev24 is not null and prev24<>0 then (close/prev24-1)*100 end,
    'candle_range_pct',case when close<>0 then (high-low)/close*100 end,'volume',volume,'prior_24bar_average_volume',vol_avg_prev,'delay_status',delay_status) features
  from ordered where timeframe in ('1h','1d')
 )
 insert into market_data.candle_outcomes(sample_key,provider,instrument_key,market_type,timeframe,entry_at,entry_price,features,outcomes,fully_labeled,updated_at)
 select md5(provider||'|'||instrument_key||'|'||timeframe||'|'||open_at::text),provider,instrument_key,market_type,timeframe,coalesce(close_at,open_at),close,features,outcomes,
  case when timeframe='1h' then outcomes->'1h'->>'label_status'='observed' and outcomes->'6h'->>'label_status'='observed' and outcomes->'24h'->>'label_status'='observed' and outcomes->'7d'->>'label_status'='observed'
   when timeframe='1d' then outcomes->'1d'->>'label_status'='observed' and outcomes->'5d'->>'label_status'='observed' and outcomes->'20d'->>'label_status'='observed' else false end,now()
 from samples on conflict(sample_key) do update set entry_price=excluded.entry_price,features=excluded.features,outcomes=excluded.outcomes,fully_labeled=excluded.fully_labeled,updated_at=now();
 get diagnostics n=row_count;
 select count(*),count(*) filter(where fully_labeled) into total,labelled from market_data.candle_outcomes;
 return jsonb_build_object('upserted',n,'samples',total,'fully_labeled',labelled,'methodology','Observed OHLCV bars only; exact hourly continuity required for hourly horizons; daily horizons count observed sessions; gaps are censored, never filled.');
end $$;
revoke all on function public.mc_market_data_refresh_outcomes() from public,anon,authenticated;
grant execute on function public.mc_market_data_refresh_outcomes() to service_role;
alter table market_data.candle_outcomes enable row level security;