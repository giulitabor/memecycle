select cron.schedule(
 'market-data-outcome-refresh-every-fifteen-minutes',
 '*/15 * * * *',
 $job$
  select net.http_post(
   'https://asyswmxkdpidaghrdffa.supabase.co/functions/v1/market-data-outcome-refresh',
   '{}'::jsonb,'{}'::jsonb,
   jsonb_build_object('Content-Type','application/json',
    'x-trench-worker-secret',(select decrypted_secret from vault.decrypted_secrets where name='trench_ingest_secret_v2' limit 1)),
   55000
  );
 $job$
);