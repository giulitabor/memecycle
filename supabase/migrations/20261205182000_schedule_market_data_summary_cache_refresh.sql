select cron.schedule(
 'market-data-summary-cache-refresh',
 '*/10 * * * *',
 $$select public.mc_refresh_market_data_summary_cache(), public.mc_refresh_historical_outcome_summary_cache();$$
);