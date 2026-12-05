-- Rebuild the next historical candle cursor from rows actually persisted, never from an attempted page.
update market_data.backfill_cursors c
set next_start_ms=coalesce((
 select (extract(epoch from max(k.open_at))*1000)::bigint+3600000
 from market_data.candles k
 where k.instrument_key=c.instrument_key
   and k.provider in ('Binance Spot Market Data','Binance USD-M Futures')
   and k.timeframe=c.timeframe
),c.target_start_ms),
completed=false,last_error=null,updated_at=now()
where c.provider in ('binance_spot','binance_futures');

-- Previous collector builds could advance a trade cursor before the batch was persisted.
update market_data.trade_cursors c
set next_from_id=null,bootstrapped=false,last_error=null,last_fetched_at=null,updated_at=now()
where not exists(select 1 from market_data.trades t where t.instrument_key=c.instrument_key);