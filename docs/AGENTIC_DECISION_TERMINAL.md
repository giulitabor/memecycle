# Agentic Decision Terminal — implementation and safety contract

## Current scope
- /agentic provides a responsive live research terminal.
- GET /api/agentic/feeds fetches public CoinGecko market context, Hugging Face model registry listings, GitHub AI-agent repository search, and arXiv preprints.
- Source failures are surfaced as unavailable; no synthetic observations or mock portfolio balances are inserted.
- GitHub stars/update timestamps are not misrepresented as commit velocity. Hugging Face downloads are cumulative, not 24-hour velocity.
- SEC 13F, GPU spot pricing, hyperscaler CapEx, credit spreads, gas and executable venue depth remain explicitly unconfigured.
- POST /api/agentic/decision is a deterministic research gate. It always abstains while required portfolio, volatility, liquidity, slippage and authorisation inputs are missing.

## Explicit non-goals
No private keys, seed phrases, wallet connection, SIWE session, EIP-1193 signer, eth_sendTransaction, DEX router, smart-contract approvals, paper fills, synthetic liquidity, or unattended live execution are implemented. The user asked for real data rather than simulation. The UI therefore shows live research only and hard-locks execution.

## Four-stage pipeline mapping
1. Ingestion: source adapters return provider observations with source labels and limitations.
2. Opportunity spotting: UI exposes observed research signals; current deterministic evaluator is not an LLM and does not claim predictive alpha.
3. Risk: mandatory unknowns fail closed. No portfolio, drawdown, credit spread, gas, depth or slippage values are fabricated.
4. Decision: ABSTAIN until independent evidence, calibrated forecasting, risk integration and explicit user authorisation exist.

## Prerequisites for later phases
Durable ingestion queue and provenance tables; dedicated SEC, CapEx, GPU and macro adapters; walk-forward validation and probability calibration; SIWE nonce/domain/chain binding and replay prevention; separate policy service; portfolio caps and drawdown hard stops; allowlisted contracts; transaction simulation; MEV/slippage limits; per-order user approval; emergency kill switch; independent security review and testnet validation.
