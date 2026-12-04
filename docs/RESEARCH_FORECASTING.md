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

`GET /api/cron/public-signal-capture` is protected by `Authorization: Bearer <CRON_SECRET>` and is scheduled once daily at 14:00 UTC. It makes three sequential keyless discovery requests plus up to three batched token-pair requests for market snapshots:
- latest token profiles;
- latest token boosts;
- top token boosts.

It stores the original provider item privately, with a content hash and a deterministic event key. Repeated identical observations are deduplicated; changed payloads create a new observation. This is a daily discovery snapshot, not continuous trade surveillance. DexScreener public endpoints are rate-limited; the collector uses three discovery calls plus up to three batched snapshot calls per run, with no aggressive retry loop.

## Pump.fun official free API option

Pump.fun now documents a read-only developer API for approved teams. Access is free after applying and receiving approval, uses a server-side bearer key, and includes public profiles, follow graph, callouts/content, leaderboards and wallet positions. Default documented budget is 2 requests/second with a 120-request bucket and 50,000 successful requests/day. Do not place a Pump.fun key in browser code. Once a key is approved, add it as the Vercel environment variable `PUMP_API_KEY`; the Pump.fun callout stream is the preferred next adapter. Until then, MEMECYCLE does not claim to ingest FOMO or Pump.fun in-app notifications automatically.

Source: https://docs.pump.fun/ and https://docs.pump.fun/limits-and-headers/


## Wallet-level trade capture and clustering

The authenticated signal-ingestion endpoint writes a separate private wallet-activity row only when an event contains an explicit wallet address field (wallet_address, walletAddress, trader.walletAddress or trader.wallet) plus token mint and buy/sell/transfer side. A trader handle, creator name or generic actor reference is never promoted into a wallet address.

A scheduled bridge now also imports high-confidence decoded Pump.fun/PumpSwap program events from the existing private `trench_intelligence.decoded_trades` schema into `mc_wallet_activity` before the daily research evaluator runs. It is idempotent on provider, signature and event index; it reads the preceding 30 days for initial backfill and then uses a six-hour overlap after the last successful sync.

Direction validation is deliberately strict:
- PumpSwap requires the IDL BuyEvent/SellEvent name and matching in/out field shape, but the normalized trader side comes from Trench eventToTrade after resolving actual base/quote mint orientation. The event name alone is not the trader's token-side action; 540 of the imported events legitimately invert the event name when the quote asset is the base mint.
- Pump.fun requires a high-confidence TradeEvent whose payload side agrees with the normalized side.
- Medium-confidence balance-delta inferences and ambiguous PumpSwap event shapes are excluded from wallet metrics.

Amount handling follows the Trench eventToTrade decoder, which uses token-account mint metadata to resolve base/quote orientation before deriving token amount, quote amount, and token-side buy/sell direction. For WSOL-quoted trades, amount_native stores SOL and token_amount stores the token UI amount. Non-SOL quote assets keep amount_native null until their quote-unit conversion is explicitly supported. USD amounts remain null until a verified historical SOL/USD conversion series is joined. Do not interpret missing amounts as zero.

The daily research evaluator builds wallet metrics from the preceding 30 days:
- observed buy and sell event counts;
- distinct buyer wallet addresses;
- a cluster-adjusted component estimate using explicit, token-specific, temporally prior funding links;
- top wallet buy-size share only where reliable USD amounts exist.

Shared-funder links are deliberately labelled low confidence. Exchange hot wallets, relayers and common services can create false links. A wallet address is not a person, and a funding edge is not proof of common control or a coordinated bundle. DexScreener profiles/boosts remain discovery signals, not executed buyer activity.

## Market snapshots and liquidity changes

The existing GET /api/cron/public-signal-capture job now also captures follow-up market snapshots. It reads signal mints from the preceding nine days and the latest stored snapshot time, then prioritises tokens with no snapshot or the oldest snapshot. It tracks up to 60 mints per chain, split into batches of 30, across at most three chains (up to six DexScreener token-pair calls per run). This means previously detected tokens continue to receive later observations even when they disappear from the latest discovery feed. The most liquid returned pair is stored as a private observation in mc_token_market_snapshots. This consolidation avoids adding extra Vercel serverless functions.

Liquidity change is computed between actual stored observations as (later_liquidity / earlier_liquidity - 1) * 100. No missing values are filled. This is a daily/low-frequency series, not intraday liquidity surveillance or a reconstruction of pool-level flows. Pair selection can change between observations, so pair address is retained for audit.

## Historical event studies

The existing GET /api/cron/forecast-resolve job also runs the wallet and event-study evaluator after forecast resolution. It evaluates discovery/alert records against subsequent observed snapshots for 24h, 72h and 168h horizons. Results include endpoint return, coarse maximum favourable/adverse movement from the available snapshots, liquidity change, sample count and methodology version.

The current daily snapshot cadence intentionally excludes 1h and 6h event-study horizons. Those horizons require a higher-frequency public swap/pool observation source; daily data must not be interpolated into intraday outcomes. Event time is anchored to received_at for discovery snapshots to avoid backdating a profile update as if it were first observed live. Results are coarse observational associations, not causal proof or trade fills.

## Forecast quality gate and real-outcome scoring

POST /api/cron/forecast-resolve with JSON body action=submit accepts a candidate token forecast from a server-side research model using Authorization: Bearer CRON_SECRET. It enforces:
- at least 100 training observations;
- at least 30 calibration observations;
- at least 80% feature coverage and no missing critical features;
- passed walk-forward validation and leakage checks;
- a normalized three-class probability vector;
- a current observed reference-price snapshot (maximum age 30 minutes for 1h, 60 minutes for 6h, and 24 hours for 24h/72h/168h).

If any gate fails, the request writes a private record to mc_forecast_abstentions and returns ABSTAIN; it does not invent probabilities. Accepted trials remain private and pending until target-time market evidence is available.

GET /api/cron/forecast-resolve runs daily at 16:00 UTC. It scores a trial against the first stored market snapshot at or after its target time, with strict tolerances (2h for 1h, 4h for 6h, 36h for longer horizons). If no suitable target-time observation appears within 48 hours, the trial is marked invalid and abstained rather than scored against a much later price. Brier score and model metrics are computed only for resolved private research trials meeting the existing minimum sample threshold. There is currently no calibrated forecast-producing model in this repository; the submit endpoint is a guarded interface, not a claim that automated forecasts are already being generated.

## Daily schedule (UTC)

- 14:00 — public profile/boost discovery plus follow-up token snapshots (up to 60 tracked mints per chain)
- 16:00 — sync verified decoded Pump.fun/PumpSwap wallet trades, resolve forecast target times, and calculate wallet metrics plus historical event studies

All raw wallet activity, wallet links, token snapshots, event-study rows, forecast trials and abstention records remain private behind RLS and service-role access. No live trading or wallet signing is performed.

Event-study performance summaries are stored in mc_event_study_metrics. They require at least 30 resolved observations per alert type and horizon before reporting positive-return rate, mean/median return, favourable/adverse excursion, liquidity change and lift versus the pooled alert sample. The pooled alert rate is a descriptive internal reference, not a true no-alert matched control; do not interpret it as causal incremental predictive value. A matched no-alert control cohort and market/sector benchmark are still needed before claiming an alert predicts returns better than the background market.


## FOMO app-feed bridge (optional, free tier)

FOMO (fomo.family) does not publish an official developer API. Its notification settings are primarily in the mobile app; the web app exposes only trader-activity alert settings. An independent, unofficial service, FOMO API (fomoapi.io), documents an app-feed WebSocket at wss://api.fomoapi.io/ws/alerts. Its free tier currently advertises 250,000 credits/month and the app-feed stream, realtime for the first 7 days on a free key and then 15 seconds delayed. The on-chain /ws/trades stream is not included in the free tier and is not used here.

A local, long-running Node.js 22+ bridge is provided at tools/fomo-bridge.mjs. It connects to the FOMO app-feed WebSocket, forwards structured alerts to the existing private /api/signals/ingest endpoint, preserves the original payload and provider timestamp, forwards explicit wallet fields only when present, reconnects with backoff and batches ingestion. It never places orders, signs transactions or accesses wallet keys.

Setup:
1. Create a free API key at https://fomoapi.io/ and review its current pricing/terms. This is a third-party, unofficial data service, not an FOMO-owned API.
2. Add SIGNAL_INGEST_SECRET to the Vercel project environment variables (use a new strong random secret, not a key shared in chat).
3. In the local WSL shell, set FOMO_API_KEY and the same SIGNAL_INGEST_SECRET, then run: node tools/fomo-bridge.mjs
4. Keep the local machine and process running for continuous capture. Do not commit .env files or API keys.

Example shell setup (enter secrets locally, not in GitHub):
- export FOMO_API_KEY='your-local-key'
- export SIGNAL_INGEST_SECRET='same-secret-configured-in-vercel'
- node tools/fomo-bridge.mjs

The app-feed is not a complete on-chain trade tape: FOMO's published feed can omit events and may apply large-activity thresholds. Missing wallet fields remain missing. The free stream becomes 15 seconds delayed after its first 7 days; the paid on-chain feed is intentionally excluded. An Android notification-listener/Tasker bridge remains a fallback if the third-party feed is not acceptable, but notification text is less structured and should be treated as an alert observation rather than verified trade data.


## Live ingestion audit — 2026-12-04

The production database audit found the following live source conditions:
- DexScreener profiles/boosts, GeckoTerminal trending pools, Jupiter recent tokens and the third-party Pump.fun launch-history feed were succeeding on the latest discovery run.
- Bitquery archive returned HTTP 403 and has been paused rather than repeatedly failing or silently consuming paid quota.
- The Hugging Face `launches` configuration returned HTTP 501 and has been paused; `launches_legacy` remains a separate historical sample. The dataset metadata endpoint also returned HTTP 401. The worker now permits a metadata fallback only when an existing archive row proves a 40-character prior revision and the recorded CC BY 4.0 licence; row-count and row endpoints must still respond successfully. A failed latest-revision recheck remains a partial status, not a clean success.
- The Trench Intelligence decoded-trade ledger contained 975 decoded records across 862 wallets and 772 tokens at audit time. The MEMECYCLE wallet bridge imports only the 944 high-confidence, direction-verifiable events (PumpSwap and Pump.fun) into the research ledger. This is a bounded observed sample, not a complete chain census.
- The Pump.fun program cursor is materially older than the PumpSwap cursor. Monitor its program-level cursor and do not infer Pump.fun coverage from PumpSwap activity.
- Wallet activity was bootstrapped with 944 real events, 832 distinct wallet addresses and 751 token mints. The initial token-level metrics were calculated from those events. The token-specific buyer cohort currently has no pairwise shared-funder edges in mc_wallet_cluster_edges. Separately, Trench's wider funding graph reports 132 funding clusters (49 high-confidence, 66 with at least three funded wallets) and 13 coordination candidates. Those are provider-derived graph results, not proof of common beneficial ownership, and are displayed separately from the stricter MEMECYCLE buyer-cohort edges.
- PumpSwap amount orientation is resolved by the upstream eventToTrade decoder using token-account mint metadata. The 944-event research archive now has 574 buys and 370 sells, 872 SOL-denominated events and 944 token amounts. Top-buyer share is computed for 484 token groups where all buy events share a comparable SOL amount basis; other groups are withheld. Historical USD conversion is still unavailable.

The agentic terminal now exposes source health, recent ingestion runs, Pump.fun/PumpSwap cursor freshness, wallet event counts, distinct trader counts and token-level buyer metrics.