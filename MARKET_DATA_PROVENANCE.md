# MEMECYCLE market-data provenance and coverage

## Non-negotiable data policy

- Market observations are accepted only with an identifiable provider, endpoint/source URL, instrument or pool key, provider event time when supplied, retrieval time, and raw provider payload.
- No synthetic prices, fabricated trades, generated candles, forward-filled values, or interpolated observations are permitted.
- Missing observations remain missing. Gaps are preserved and must be considered by any downstream model.
- Provider timestamps and retrieval timestamps are separate fields. A fresh HTTP response does not prove that the underlying quote is real-time.
- Delay status is stored per record. `unknown` and `delayed_or_unknown` are never promoted to live.
- OHLCV rows are marked observed and the database rejects rows marked as imputed.
- A DEX liquidity USD estimate is not a pool reserve and is not an executable quote. Reserve fields remain null unless a reserve value is directly decoded from an on-chain event or account layout.
- An order-book snapshot is not a continuous reconstructed book. A depth snapshot must not be presented as a guaranteed executable fill.

## Providers and actual fields

### Binance Spot public market data
Base: `https://data-api.binance.vision`

- `/api/v3/ticker/bookTicker`: best bid and ask.
- `/api/v3/depth?limit=20`: observed top-20 bid/ask levels and quote depth.
- `/api/v3/ticker/24hr`: last price and rolling 24-hour volume.
- `/api/v3/klines?interval=1h`: observed 1-hour OHLCV; paginated to a 90-day target.
- `/api/v3/aggTrades`: actual exchange aggregate trades. The collector bootstraps the latest page and advances an ID cursor to preserve subsequent trades. This is not a claim that pre-bootstrap trades are complete.

REST quote/depth timestamps are not supplied consistently, so delay is labelled `unknown`. Candle and aggregate-trade event timestamps are retained from Binance.

### Binance USD-M Futures
Base: `https://fapi.binance.com`

- `/fapi/v1/premiumIndex`: mark price, index price, latest funding rate and provider time. Basis is the arithmetic difference between the returned mark and index values, retained with both raw inputs.
- `/fapi/v1/openInterest`: current open interest.
- `/futures/data/openInterestHist?period=1h`: hourly open-interest history (provider documents a rolling latest-month window; periods with no trades may be absent).
- `/fapi/v1/fundingRate`: historical funding rates.
- `/fapi/v1/depth?limit=20`: observed futures order-book snapshot.
- `/fapi/v1/klines?interval=1h`: observed futures OHLCV; paginated to a 90-day target.
- `wss://fstream.binance.com/market/ws/!forceOrder@arr`: public liquidation snapshot stream. The collector listens for a bounded 8-second window per five-minute run. Binance publishes at most the latest liquidation snapshot per symbol per 1-second interval. This is sampled activity, not a complete liquidation tape; no event is created when the stream emits none.

### Yahoo Finance chart data
Endpoint: `https://query1.finance.yahoo.com/v8/finance/chart/{symbol}`

Daily observed bars are collected for:
- `GC=F`: gold futures continuous symbol
- `SI=F`: silver futures continuous symbol
- `HG=F`: copper futures continuous symbol
- `^GSPC`: S&P 500
- `^DJI`: Dow Jones Industrial Average
- `^IXIC`: NASDAQ Composite

These are reference/history observations only. Delay is labelled `delayed_or_unknown`; this feed is not an exchange-direct executable quote, and no intraday bid/ask or order book is claimed. Continuous futures symbols may reflect provider roll methodology.

### DexScreener
Endpoint: `https://api.dexscreener.com/token-pairs/v1/solana/{tokenAddress}`

Collected fields include token mint, pair/pool address, venue, quoted USD price, reported USD liquidity, 24-hour volume, and reported buy/sell counts. These are provider-reported pool-market snapshots; event timestamp is not supplied consistently, so event time remains null and retrieval time is recorded by the database. DexScreener does not supply the actual base/quote reserve amounts in this endpoint. Those fields remain null.

### Jupiter Swap API v2 route quotes
Endpoint: `https://api.jup.ag/swap/v2/order`

- Keyless public requests are used at a maximum of 0.5 requests per second, with spacing between calls.
- The collector requests a SOL-to-token buy route and a token-to-SOL sell route for a small rotating set of recent active tokens.
- The returned input/output amounts, route plan, price impact and raw response are preserved. The implied buy-side ask and sell-side bid are stored separately.
- No taker wallet is supplied, no transaction is requested or signed, and no swap is executed. A route quote is not a guaranteed fill; it can change before a transaction is built or submitted.
- Delay is labelled `unknown` because the quote response does not provide a matching-engine event timestamp.

### GeckoTerminal
Endpoint: `https://api.geckoterminal.com/api/v2/networks/solana/pools/{pool}/ohlcv/hour`

Observed hourly OHLCV is backfilled for Solana pools to a 90-day target. The backfill is paginated, rate-limited and prioritises Pump.fun pools. No candles are synthesized to bridge missing hours. The historical pool backfill queue and sample labels remain separate from Binance instrument candles.

### Solana Mainnet RPC and official Pump program IDLs
- `getTransaction` results are decoded against the official Pump.fun and PumpSwap Anchor event IDLs.
- Actual transaction signatures, slots, event times, token/quote mints, side and amounts are stored as decoded on-chain trades.
- `getAccountInfo` with `jsonParsed` is used for mint decimals, supply, mint authority and freeze authority.
- Pump.fun/PumpSwap virtual reserves are stored only when explicitly present in decoded program events and are labelled as virtual reserves. They are not represented as actual withdrawable pool reserves.

### Quote units and freshness

Each quote observation now carries an explicit `quote_asset` field. Binance spot/perpetual prices are denominated in USDT; Yahoo Finance instrument prices are USD references; Jupiter token route quotes are denominated in SOL. Historical rows created before this field existed remain null rather than having their units guessed.

A provider's successful retrieval status is separate from market-data delay. For example, a recent Binance REST quote can be successfully retrieved while its market-event delay remains `unknown`.

## Unified storage

Schema: `market_data`

- `instruments`: canonical provider/instrument registry.
- `observations`: source-attributed quotes, tickers, funding, open interest, basis, mark/index, liquidations and DEX market snapshots.
- `candles`: observed OHLCV only, unique by provider/instrument/timeframe/open time.
- `trades`: Binance aggregate trades and Pump.fun/PumpSwap decoded on-chain swaps.
- `orderbooks`: timestamped or explicitly unknown-delay depth snapshots.
- `pool_snapshots`: provider pool market data and explicitly sourced reserve observations.
- `token_authorities`: on-chain mint/contract authority snapshots.
- `provider_runs`: collector status and source-level errors.
- `backfill_cursors` and `trade_cursors`: resumable historical and incremental ingestion cursors.

The private summary RPC `mc_market_data_summary()` exposes counts, provider health, latest quote observations, candle coverage and trade coverage to the Agentic Terminal. Raw provider payloads remain in the database, not in the public dashboard response.

## Cross-asset candle outcomes

The `market_data.candle_outcomes` table labels each observed 1h and 1d candle:
- 1h bars: 1h, 6h, 24h and 7d forward terminal returns, maximum favourable excursion and maximum adverse excursion.
- 1d bars: 1, 5 and 20 observed-session forward outcomes.
- Features are strictly backward-looking: prior-bar returns, candle range, volume and prior-window average volume.
- Hourly outcomes require exact continuous hourly bars. Missing intervals are censored; daily labels count observed sessions, so weekends and market holidays are not filled.
- No synthetic candles or future observations are used as features.

The separate Solana DEX outcome table continues to label pool-level hourly paths. The two datasets are not merged because their quote units, venue microstructure and observation semantics differ.

## Known coverage gaps

- Binance aggregate trade capture starts from its bootstrap page and continues forward by trade ID; a deep 90-day CEX trade tape is not yet complete.
- Binance order books are REST snapshots, not a continuously sequenced local order book.
- Liquidation stream coverage is sampled in 8-second windows every five minutes and cannot be treated as complete.
- Jupiter route quotes are now captured for a small rotating set of active Solana tokens. Coverage is rate-limited and not universal; DexScreener prices/liquidity remain reference snapshots, not executable quotes.
- Solana pool reserve decoding is not yet implemented for every Raydium, Meteora and Orca account layout. Missing reserves stay null.
- Yahoo Finance daily bars do not provide executable metal/index quotes or depth.
- No direct credit-spread, GPU spot, hyperscaler CapEx, or cross-venue futures basis coverage is configured.
- No provider API keys are configured for paid institutional feeds. Public endpoints are used where available.

## Model-use gate

Do not train or score a model as though this is a complete market history until coverage tests pass. Each feature must retain provider, instrument, event-time and freshness semantics. Walk-forward validation must use only observations available at the decision timestamp. Do not forward-fill missing candles, convert missing trades to zero, or use retrieval time as a substitute for provider event time.
