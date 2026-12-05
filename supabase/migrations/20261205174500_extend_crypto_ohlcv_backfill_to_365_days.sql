update market_data.backfill_cursors
set target_start_ms=floor(extract(epoch from now()-interval '365 days')*1000)::bigint,
    next_start_ms=floor(extract(epoch from now()-interval '365 days')*1000)::bigint,
    completed=false,last_fetched_at=null,last_error=null,updated_at=now()
where provider in ('binance_spot','binance_futures')
  and timeframe='1h'
  and instrument_key in (
   'binance:spot:BTCUSDT','binance:spot:ETHUSDT','binance:spot:SOLUSDT','binance:spot:BNBUSDT','binance:spot:XRPUSDT',
   'binance:um:BTCUSDT','binance:um:ETHUSDT','binance:um:SOLUSDT'
  );
