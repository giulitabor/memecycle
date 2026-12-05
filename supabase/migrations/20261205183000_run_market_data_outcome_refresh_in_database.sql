select cron.unschedule(6);
select cron.schedule(
 'market-data-outcome-refresh-db',
 '*/15 * * * *',
 'select public.mc_market_data_refresh_outcomes();'
);