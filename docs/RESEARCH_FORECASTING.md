# Research and forecasting infrastructure

## Status

This release adds the private event-ingestion and forecast-evaluation foundation. It does **not** yet produce calibrated trading probabilities. Forecast rows are to be written only by a separately validated research model; the system must abstain until enough clean historical samples exist.

## Signal capture

POST /api/signals/ingest accepts authenticated batches (up to 100 events) from alert systems and research adapters.

Headers:
- Authorization: Bearer <SIGNAL_INGEST_SECRET> (falls back to CRON_SECRET for initial setup)
- Content-Type: application/json

Body:
\`\`\`json
{
  "events": [{
    "source": "pumpfun",
    "source_event_id": "provider-unique-event-id",
    "occurred_at": "2026-12-03T09:30:00Z",
    "event_type": "buy",
    "chain": "solana",
    "mint": "TOKEN_MINT_ADDRESS",
    "symbol": "EXAMPLE",
    "side": "buy",
    "actor_ref": "wallet-or-profile-reference",
    "price_usd": 0.00001,
    "market_cap_usd": 100000,
    "liquidity_usd": 25000,
    "volume_usd": 3000,
    "payload": {"provider_specific": "original event fields"}
  }]
}
\`\`\`

Allowed source labels: pumpfun, fomo, pumpfomo, dexscreener, geckoterminal, manual. Event IDs are deduplicated by (source, source_event_id). Original provider payload is retained privately with a SHA-256 fingerprint. The endpoint does not claim the source is official or complete.

The ingestion API does not connect to paid FOMO or PumpFOMO services automatically. Provider credentials and paid streams are not required to deploy the core system. A user-owned adapter can forward alerts if the provider permits it. Pump.fun callouts and trader activity should be treated as attention/intent signals, not proof of executed buys or genuine demand.

## Forecast trials

mc_forecast_trials stores immutable, timestamped predictions and later outcomes. Horizons supported: 1h, 6h, 24h, 72h and 168h. feature_snapshot must include at least reference_price_usd and may include a flat_band_pct (default 1%). Each record includes model version, probability vector, confidence/abstention, features and evidence.

POST /api/cron/forecast-resolve (or GET) resolves due token forecasts using the most liquid DexScreener pair available at evaluation time. It records directional outcome and multiclass Brier score. It does not reconstruct the exact price at the target timestamp and should therefore be considered a coarse close-out label, not a tick-accurate event study. Missing prices remain pending.

## Security and visibility

The three research tables have RLS enabled, no anon/authenticated grants, and service-role-only access. New signal events and forecasts are private by default. Existing private archive rows are untouched. Do not expose raw trader/wallet activity publicly without a separate privacy and publication review.

## How to interpret FOMO / Pump.fun alerts

Useful inputs:
- new launch / migration / pool creation;
- creator or deployer activity;
- repeated independent buyer count and wallet diversity;
- followed trader buy/sell events;
- callout or thesis publication;
- liquidity additions/removals;
- first sell after a large buy;
- bundle / cluster concentration where independently observable.

For each alert, measure subsequent 5m/15m/1h/6h/24h returns, max adverse/favourable excursion, liquidity survival, buyer retention and drawdown. Compare against same-token baseline, BTC/SOL market movement, sector basket and matched launches. Deduplicate reposts and repeated alerts. Record event time separately from ingestion time. Never use a post-move notification as a pre-move predictor.

## Forecast research standards

1. Preserve raw timestamps and provider identity; never backdate ingestion time to event time.
2. Keep train, validation and test periods chronological. Use walk-forward evaluation.
3. Include simple baselines (base-rate, momentum, market/sector-only) before adding alert features.
4. Test incremental value: does an alert improve out-of-sample performance beyond price, volume, liquidity and market regime?
5. Correct for multiple testing and prevent token/creator leakage across splits.
6. Report Brier score, calibration, directional accuracy, coverage, sample size and confidence intervals.
7. Publish probabilities only after minimum sample thresholds and calibration checks. Otherwise return ABSTAIN.
8. Track source staleness, gaps, rate limits and coverage. Missing data is not a negative signal.

## Environment variables

- SUPABASE_URL (or existing VITE_SUPABASE_URL)
- SUPABASE_SERVICE_ROLE_KEY (server-side only)
- CRON_SECRET (resolver authorization)
- SIGNAL_INGEST_SECRET (recommended separate secret for external signal forwarding)

Never expose service-role keys or ingestion secrets in browser bundles.

## Free public discovery capture

`GET /api/cron/public-signal-capture` is protected by `Authorization: Bearer <CRON_SECRET>` and is scheduled once daily at 14:00 UTC. It makes three sequential keyless DexScreener requests:
- latest token profiles;
- latest token boosts;
- top token boosts.

It stores the original provider item privately, with a content hash and a deterministic event key. Repeated identical observations are deduplicated; changed payloads create a new observation. This is a daily discovery snapshot, not continuous trade surveillance. DexScreener public endpoints are rate-limited; the collector intentionally uses only three calls per run and does not retry aggressively.

## Pump.fun official free API option

Pump.fun now documents a read-only developer API for approved teams. Access is free after applying and receiving approval, uses a server-side bearer key, and includes public profiles, follow graph, callouts/content, leaderboards and wallet positions. Default documented budget is 2 requests/second with a 120-request bucket and 50,000 successful requests/day. Do not place a Pump.fun key in browser code. Once a key is approved, add it as the Vercel environment variable `PUMP_API_KEY`; the Pump.fun callout stream is the preferred next adapter. Until then, MEMECYCLE does not claim to ingest FOMO or Pump.fun in-app notifications automatically.

Source: https://docs.pump.fun/ and https://docs.pump.fun/limits-and-headers/
