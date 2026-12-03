import { createHash } from "node:crypto";

const MAX_EVENTS = 100;
const ALLOWED_SOURCES = new Set(["pumpfun", "fomo", "pumpfomo", "dexscreener", "geckoterminal", "manual"]);

const cleanText = (value, max = 180) => {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
};
const finite = value => {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const secret = process.env.SIGNAL_INGEST_SECRET || process.env.CRON_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !supabaseUrl || !serviceKey) {
    return res.status(503).json({ error: "Signal ingestion is not configured.", required_environment: ["SIGNAL_INGEST_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] });
  }
  if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: "Unauthorized" });

  const input = Array.isArray(req.body?.events) ? req.body.events : [req.body];
  if (!input.length || input.length > MAX_EVENTS) return res.status(400).json({ error: `Send between 1 and ${MAX_EVENTS} events per request.` });

  const rows = [];
  const walletRows = [];
  for (const event of input) {
    const source = cleanText(event?.source, 32)?.toLowerCase();
    const eventId = cleanText(event?.source_event_id || event?.eventId || event?.tradeId || event?.signature, 200);
    const occurred = event?.occurred_at || event?.timestamp || event?.createdAt || event?.blockTime;
    const occurredAt = occurred ? new Date(typeof occurred === "number" ? (occurred < 1e12 ? occurred * 1000 : occurred) : occurred) : new Date();
    const eventType = cleanText(event?.event_type || event?.type || event?.alertType || event?.kind, 80);
    if (!ALLOWED_SOURCES.has(source) || !eventId || !eventType || Number.isNaN(occurredAt.getTime())) continue;

    const token = event?.token && typeof event.token === "object" ? event.token : {};
    const payload = event?.payload && typeof event.payload === "object" ? event.payload : event;
    const payloadText = JSON.stringify(payload);
    rows.push({
      source,
      source_event_id: eventId,
      chain: cleanText(event?.chain || token.chain || event?.network, 40),
      mint: cleanText(event?.mint || event?.tokenAddress || token.address || event?.address, 160),
      symbol: cleanText(event?.symbol || token.ticker || token.symbol, 40),
      event_type: eventType,
      side: cleanText(event?.side || event?.action, 16)?.toLowerCase(),
      actor_ref: cleanText(event?.actor_ref || event?.trader?.handle || event?.trader?.userId || event?.creator, 160),
      occurred_at: occurredAt.toISOString(),
      price_usd: finite(event?.price_usd ?? event?.priceUsd),
      market_cap_usd: finite(event?.market_cap_usd ?? event?.marketCapUsd),
      liquidity_usd: finite(event?.liquidity_usd ?? event?.liquidityUsd),
      volume_usd: finite(event?.volume_usd ?? event?.volumeUsd ?? event?.amountUsd),
      payload,
      payload_sha256: createHash("sha256").update(payloadText).digest("hex"),
      visibility: "private"
    });

    // Only explicit wallet-address fields qualify; handles/creator names are not wallets.
    const walletMint = cleanText(event?.mint || event?.tokenAddress || token.address || event?.address, 160);
    const walletAddress = cleanText(event?.wallet_address || event?.walletAddress || event?.trader?.walletAddress || event?.trader?.wallet, 160);
    const funderWallet = cleanText(event?.funder_wallet || event?.funderWallet || event?.funding_wallet || event?.fundingWallet, 160);
    const creatorWallet = cleanText(event?.creator_wallet || event?.creatorWallet, 160);
    const side = cleanText(event?.side || event?.action, 16)?.toLowerCase();
    if (walletAddress && walletMint && (side === "buy" || side === "sell" || side === "transfer")) {
      walletRows.push({
        source, source_event_id: eventId,
        chain: cleanText(event?.chain || token.chain || event?.network, 40) || "unknown",
        mint: walletMint,
        wallet_address: walletAddress,
        funder_wallet: funderWallet,
        creator_wallet: creatorWallet,
        side,
        occurred_at: occurredAt.toISOString(),
        amount_native: finite(event?.amount_native ?? event?.amountNative),
        amount_usd: finite(event?.amount_usd ?? event?.amountUsd),
        token_amount: finite(event?.token_amount ?? event?.tokenAmount),
        tx_signature: cleanText(event?.tx_signature || event?.signature || event?.transactionHash, 200),
        payload
      });
    }
  }

  if (!rows.length) return res.status(400).json({ error: "No valid events. Each event needs an allowed source, unique source event id, event type and valid timestamp." });

  try {
    const base = new URL(supabaseUrl);
    if (base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co")) {
      return res.status(500).json({ error: "SUPABASE_URL must be a valid HTTPS Supabase project URL." });
    }
    const response = await fetch(`${base.origin}/rest/v1/mc_research_signals?on_conflict=source,source_event_id`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": `Bearer ${serviceKey}`,
        "apikey": serviceKey,
        "prefer": "resolution=ignore-duplicates,return=representation"
      },
      body: JSON.stringify(rows),
      signal: AbortSignal.timeout(20000)
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) return res.status(502).json({ error: "Database rejected signal batch.", detail: typeof body === "string" ? body.slice(0, 300) : body });
    let walletAccepted = 0;
    if (walletRows.length) {
      const walletResponse = await fetch(`${base.origin}/rest/v1/mc_wallet_activity?on_conflict=source,source_event_id`, {
        method: "POST",
        headers: { "content-type": "application/json", "authorization": `Bearer ${serviceKey}`, "apikey": serviceKey, "prefer": "resolution=ignore-duplicates,return=representation" },
        body: JSON.stringify(walletRows), signal: AbortSignal.timeout(20000)
      });
      const walletBody = await walletResponse.json().catch(() => null);
      if (!walletResponse.ok) return res.status(502).json({ error: "Signal batch saved but wallet activity write failed.", detail: walletBody });
      walletAccepted = Array.isArray(walletBody) ? walletBody.length : 0;
    }
    return res.status(202).json({ accepted: Array.isArray(body) ? body.length : 0, submitted: rows.length, duplicates_ignored: rows.length - (Array.isArray(body) ? body.length : 0), wallet_activity_accepted: walletAccepted, wallet_activity_submitted: walletRows.length, stored_as: "private", note: "Only explicit wallet-address fields are counted; profile handles are never treated as wallets." });
  } catch (error) {
    return res.status(502).json({ error: "Signal ingestion failed.", detail: String(error).slice(0, 300) });
  }
}
