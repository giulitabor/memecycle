# Historical outcome dataset

## Current design

The historical dataset has two independent, real-data paths.

### 1. On-chain trade-path samples

- Table: trench_intelligence.historical_outcome_samples
- One row per qualifying observed buy event with a SOL quote and high/medium decode confidence.
- Features are calculated from the preceding five minutes, including buy/sell counts, unique buyers/sellers, volume and buy pressure.
- Forward horizons: 5m, 15m, 1h, 6h, 24h and 7d.
- A horizon is labelled only when a subsequent on-chain trade is observed inside its grace window. Missing forward trades remain explicitly censored; no price is invented.

### 2. Hourly market-path samples

- Candle table: trench_intelligence.historical_pool_candles
- Outcome table: trench_intelligence.historical_candle_outcome_samples
- Backfill state: trench_intelligence.historical_pool_backfill
- Source: GeckoTerminal public Solana pool OHLCV endpoint, USD-denominated hourly candles.
- One sample per observed hourly candle. The sample entry is the candle close; features use only that candle and earlier candles.
- Forward horizons: 1h, 6h, 24h and 7d.
- High/low paths and terminal returns are stored only when enough subsequent hourly candles exist. Missing intervals are retained as censored, not filled forward.

## Pump.fun cursor repair

The worker and ingest normalizer had an invalid Pump.fun program address with an extra n. The bad cursor was archived as invalid and replaced with a clean cursor for the official Pump.fun program ID. The first corrected worker scan advanced both Pump.fun and PumpSwap cursors to current block times.

The worker still uses a conservative Solana RPC budget. Its cursor being fresh does not mean every Pump.fun transaction has been archived: the current hydration cap is small, and the RPC provider's 1,000-signature page is not a full historical archive. Pump.fun launch discovery and market-pool OHLCV backfill are complementary coverage paths.

## Backfill operation

The trench-market-history Edge Function is invoked by a one-minute Supabase cron job. It processes up to three pools per minute with spacing between public API requests, prioritizes Pump.fun pools, and uses the public GeckoTerminal endpoint without a paid data key. Each pool's hourly candles are upserted idempotently and the outcome samples are refreshed. Errors are recorded for retry; no fabricated candles are inserted.

The initial queue contains 1,831 pool IDs: 662 Pump.fun pair records plus 1,169 non-Pump.fun pool IDs drawn from the public pair index and observed on-chain pool references. The pair index includes 328 PumpSwap, 65 Meteora, 13 Raydium, 5 Meteora DBC and 1 GeckoTerminal-labelled pool; additional observed pool addresses extend that set. The backfill is ongoing; counts in the Agentic Terminal are live.

## Validation policy

These rows are a dataset, not a validated prediction model. Do not publish probabilities or enable execution until:
1. the pool backfill has reached adequate coverage;
2. token/pool identity and timestamp alignment have been checked;
3. censored and inactive pools are handled explicitly;
4. train/test splits are time-ordered and leakage-safe;
5. outcomes are evaluated with walk-forward validation and baseline comparisons.

Paper and live order execution remain disabled in this research pipeline.
