select cron.schedule(
 'market-data-collector-every-five-minutes',
 '*/5 * * * *',
 $job$
  select net.http_post(
   'https://asyswmxkdpidaghrdffa.supabase.co/functions/v1/market-data-collector',
   '{}'::jsonb,'{}'::jsonb,
   jsonb_build_object('Content-Type','application/json',
    'x-trench-worker-secret',(select decrypted_secret from vault.decrypted_secrets where name='trench_ingest_secret_v2' limit 1)),
   55000
  );
 $job$
);