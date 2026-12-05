update market_data.backfill_cursors
set last_fetched_at=null,updated_at=now()
where provider in ('binance_spot','binance_futures') and not completed;