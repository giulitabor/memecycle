create or replace function public.mc_market_data_yahoo_due()
returns boolean language sql security definer set search_path=market_data,public,pg_temp as $$
 select coalesce(max(received_at)<now()-interval '6 hours',true) from market_data.observations where provider='Yahoo Finance Chart'
$$;
create or replace function public.mc_market_data_derivative_history_due()
returns boolean language sql security definer set search_path=market_data,public,pg_temp as $$
 select coalesce(max(received_at)<now()-interval '1 hour',true) from market_data.observations where provider='Binance USD-M Futures' and provider_endpoint='/futures/data/openInterestHist'
$$;
revoke all on function public.mc_market_data_yahoo_due() from public,anon,authenticated;
revoke all on function public.mc_market_data_derivative_history_due() from public,anon,authenticated;
grant execute on function public.mc_market_data_yahoo_due() to service_role;
grant execute on function public.mc_market_data_derivative_history_due() to service_role;