-- One GeckoTerminal public OHLCV request per minute, independent of the Solana RPC budget.
select cron.schedule(
  'trench-market-history-backfill',
  '* * * * *',
  $job$
    select net.http_post(
      'https://asyswmxkdpidaghrdffa.supabase.co/functions/v1/trench-market-history',
      '{}'::jsonb,'{}'::jsonb,
      jsonb_build_object('Content-Type','application/json',
        'x-trench-worker-secret',(select decrypted_secret from vault.decrypted_secrets where name='trench_ingest_secret_v2' limit 1)),
      55000
    );
  $job$
);