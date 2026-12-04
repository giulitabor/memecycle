const INITIAL_BACKFILL_DAYS = 30;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const SOURCE = "trench_intelligence_trades";

function tokenAmount(raw, decimals) {
  if (raw == null || decimals == null || !Number.isInteger(Number(decimals)) || Number(decimals) < 0 || Number(decimals) > 18) return null;
  try {
    const n = BigInt(String(raw));
    const places = Number(decimals);
    if (places === 0) return n.toString();
    const base = 10n ** BigInt(places);
    const whole = n / base;
    const fraction = (n % base).toString().padStart(places, "0").replace(/0+$/, "");
    return fraction ? whole.toString() + "." + fraction : whole.toString();
  } catch { return null; }
}

function decodeDirection(row) {
  if (row.venue === "pumpswap") {
    const fields = row.event_payload?.eventPayload?.fields || {};
    if (row.event_type === "BuyEvent" && fields.base_amount_out != null && fields.quote_amount_in != null) return "buy";
    if (row.event_type === "SellEvent" && fields.base_amount_in != null && fields.quote_amount_out != null) return "sell";
    return null;
  }
  if (row.venue === "pump_fun" && row.event_type === "TradeEvent") {
    const payloadSide = row.event_payload?.side;
    return (payloadSide === "buy" || payloadSide === "sell") && payloadSide === row.side ? payloadSide : null;
  }
  return null;
}

export async function syncTrenchWalletActivity(db) {
  const stateResponse = await db("mc_discovery_sources?select=last_success_at&source_key=eq." + encodeURIComponent(SOURCE) + "&limit=1");
  if (!stateResponse.ok) throw new Error("Could not read wallet sync cursor: HTTP " + stateResponse.status);
  const stateRows = await stateResponse.json();
  const previous = stateRows[0]?.last_success_at ? Date.parse(stateRows[0].last_success_at) : NaN;
  const since = Number.isFinite(previous) ? new Date(previous - 6 * 60 * 60 * 1000).toISOString() : new Date(Date.now() - INITIAL_BACKFILL_DAYS * 86400000).toISOString();
  const headers = { "Accept-Profile": "trench_intelligence" };
  const all = [];
  let pages = 0, truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = "decoded_trades?select=signature,event_index,venue,event_type,token_mint,quote_mint,side,trader,pool,token_amount_raw,token_decimals,amount_sol,price_sol,decode_confidence,event_payload,slot,block_time&block_time=gte." + encodeURIComponent(since) + "&venue=in.(pumpswap,pump_fun)&event_type=in.(BuyEvent,SellEvent,TradeEvent)&decode_confidence=eq.high&order=block_time.asc,signature.asc,event_index.asc&limit=" + PAGE_SIZE + "&offset=" + (page * PAGE_SIZE);
    const response = await db(query, { headers });
    if (!response.ok) throw new Error("Could not read decoded on-chain trades: HTTP " + response.status);
    const rows = await response.json();
    pages++;
    if (!Array.isArray(rows) || !rows.length) break;
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    if (page === MAX_PAGES - 1) truncated = true;
  }
  const linksResponse = await db("wallet_funding_links?select=funder_wallet,funded_wallet,first_funding_at,first_buy_at,minutes_before_first_buy,funded_mints,confidence&first_buy_at=not.is.null&confidence=in.(medium,high)&order=first_funding_at.desc&limit=1000", { headers });
  if (!linksResponse.ok) throw new Error("Could not read wallet funding evidence: HTTP " + linksResponse.status);
  const links = await linksResponse.json();
  const byFundedWallet = new Map();
  for (const link of links) {
    if (!link.funded_wallet || !link.funder_wallet || !Array.isArray(link.funded_mints)) continue;
    if (!byFundedWallet.has(link.funded_wallet)) byFundedWallet.set(link.funded_wallet, []);
    byFundedWallet.get(link.funded_wallet).push(link);
  }
  const rows = [];
  let rejected = 0, linkedFunders = 0;
  for (const trade of all) {
    const side = decodeDirection(trade);
    if (!side || !trade.signature || !trade.trader || !trade.token_mint || !trade.block_time) { rejected++; continue; }
    const eventTime = Date.parse(trade.block_time);
    const candidates = byFundedWallet.get(trade.trader) || [];
    const funding = candidates.find(link => link.funded_mints.includes(trade.token_mint) && Date.parse(link.first_funding_at) <= eventTime && Date.parse(link.first_buy_at) <= eventTime);
    if (funding) linkedFunders++;
    rows.push({
      source: SOURCE, source_event_id: String(trade.venue) + ":" + String(trade.signature) + ":" + String(trade.event_index ?? 0),
      chain: "solana", mint: String(trade.token_mint), wallet_address: String(trade.trader),
      funder_wallet: funding?.funder_wallet || null, creator_wallet: null, side,
      occurred_at: new Date(eventTime).toISOString(),
      amount_native: trade.amount_sol == null ? null : String(trade.amount_sol), amount_usd: null,
      token_amount: tokenAmount(trade.token_amount_raw, trade.token_decimals), tx_signature: String(trade.signature),
      payload: { provider: "trench_intelligence.decoded_trades", venue: trade.venue, program_event: trade.event_type,
        direction_source: "Pump program IDL event name", raw_decoder_side: trade.side ?? null,
        decoder_side_mismatch: trade.side != null && trade.side !== side, decode_confidence: trade.decode_confidence,
        pool: trade.pool ?? null, quote_mint: trade.quote_mint ?? null, price_sol: trade.price_sol == null ? null : String(trade.price_sol),
        upstream_amount_sol_unverified: trade.amount_sol == null ? null : String(trade.amount_sol), upstream_token_amount_raw: trade.token_amount_raw == null ? null : String(trade.token_amount_raw), upstream_quote_amount_raw: trade.event_payload?.quoteAmountRaw == null ? null : String(trade.event_payload.quoteAmountRaw), slot: trade.slot ?? null, event_index: trade.event_index ?? 0,
        event_payload: trade.event_payload ?? {},
        funding_evidence: funding ? { funder_wallet: funding.funder_wallet, first_funding_at: funding.first_funding_at,
          first_buy_at: funding.first_buy_at, minutes_before_first_buy: funding.minutes_before_first_buy, confidence: funding.confidence,
          interpretation: "Provider-indexed funding link; candidate relationship, not proof of common ownership." } : null }
    });
  }
  let inserted = 0, duplicates = 0;
  for (let i = 0; i < rows.length; i += 250) {
    const batch = rows.slice(i, i + 250);
    const response = await db("mc_wallet_activity?on_conflict=source,source_event_id", { method: "POST",
      headers: { prefer: "resolution=ignore-duplicates,return=representation" }, body: JSON.stringify(batch) });
    if (!response.ok) throw new Error("Wallet activity archive write failed: HTTP " + response.status);
    const saved = await response.json(); const n = Array.isArray(saved) ? saved.length : 0;
    inserted += n; duplicates += batch.length - n;
  }
  const completedAt = new Date().toISOString();
  const state = await db("mc_discovery_sources?on_conflict=source_key", { method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ source_key: SOURCE, provider: "Trench Intelligence / decoded Pump.fun + PumpSwap IDL events",
      endpoint: "trench_intelligence.decoded_trades", enabled: true, last_success_at: completedAt,
      last_error_at: null, last_error: null, records_seen: all.length, updated_at: completedAt, cursor_value: Math.floor(Date.now() / 1000) }) });
  if (!state.ok) throw new Error("Could not advance wallet sync cursor: HTTP " + state.status);
  return { status: truncated ? "partial" : "ok", source: SOURCE, since, completed_at: completedAt, pages_read: pages,
    decoded_trade_rows_read: all.length, wallet_activity_inserted: inserted, duplicates_ignored: duplicates,
    rejected_rows: rejected, funding_links_available: links.length, trades_with_temporal_funding_evidence: linkedFunders,
    pump_swap_side_mismatches_resolved_by_idl_field_shape: rows.filter(r => r.payload.decoder_side_mismatch).length, truncated,
    amount_usd: "null until a verified historical SOL/USD conversion source is joined; amount_native stores SOL only",
    note: "High-confidence decoded Pump.fun/PumpSwap events only. PumpSwap direction requires IDL event name plus matching in/out field shape; Pump.fun direction requires matching TradeEvent payload and normalized side. PumpSwap amount fields are retained raw pending a verified token/quote orientation fix. USD amounts are never inferred. Funding links remain candidate relationships, not identity proof." };
}
