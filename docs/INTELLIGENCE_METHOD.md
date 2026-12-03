# MEMECYCLE Intelligence: research contract

## Scope
Multi-chain, multi-asset public-data research for established crypto assets, meme tokens, topics and sectors. The interface is read-only. No wallet connection, signing, order placement or paid API dependency is introduced.

## Public source registry
- DexScreener public API: DEX pair search, pool liquidity, volume, pair-level price changes and transactions.
- GeckoTerminal public API: DEX pool OHLCV history.
- CoinGecko public API: asset identity, market metadata and historical market data where available.
- Binance public market-data endpoints: venue-specific OHLCV candles for listed USDT pairs.
- DeFiLlama public API: protocol TVL and stablecoin context (subsequent integration).
- Native chain sources: Solana JSON-RPC, Algorand Indexer, Ethereum JSON-RPC and Base public RPCs (subsequent enrichment).
- Primary-source event feeds: official project announcements, governance forums, exchange notices, regulatory releases and protocol release notes. Search-engine results are leads, never primary evidence.

## Evidence labels
Every future research record must distinguish: observed fact, provider-reported value, source claim, analyst hypothesis, statistical association and validated predictive relationship. Every observation must retain provider, endpoint, retrieval time, source timestamp, asset/pair/chain identity, units and any known coverage limitations.

## Methods
1. Event studies: define the event timestamp from a primary source, estimate abnormal returns against a pre-declared benchmark and compare pre/post windows.
2. Lead/lag: compare timestamp-aligned returns and test multiple lags; correct for multiple comparisons.
3. Granger tests: test incremental predictive content, not structural causality.
4. Transfer entropy / mutual information: detect nonlinear dependence with permutation-based significance checks.
5. Hawkes / event clustering: assess whether event intensity in one series precedes intensity in another.
6. Dynamic correlation / DCC-GARCH and rolling windows: allow regime-dependent relationships.
7. Network graph: nodes are assets, sectors, protocols, wallets, events and narratives; edges retain direction, time window, evidence type and confidence.
8. Anomaly detection: volume, liquidity, spread, trade imbalance, holder concentration and attention anomalies relative to each asset's own baseline.

## Probability gates
No numerical future probability is published until the asset has adequate timestamp-aligned history and a walk-forward test. The model must:
- use time-ordered train/validation/test splits;
- use only information available at each prediction timestamp;
- compare against unconditional/base-rate and simple momentum baselines;
- report sample count, horizon, outcome definition and confidence interval;
- evaluate Brier score, log loss, calibration and precision/recall;
- correct for multiple testing and report when coverage is insufficient;
- abstain for thinly traded tokens, stale candles, missing liquidity or unverified asset identity.

A correlation, Granger result, network edge or news search result is not proof of cause. A statistical association is not a forecast until it survives out-of-sample evaluation.

## Safety and cost
No live trading, private keys, signing, paid API subscriptions or unapproved spending. Prefer keyless/free original public endpoints. Respect provider rate limits, cache responses, use exponential backoff and display stale/failed-source states. No fabricated or interpolated market observations.
