import { createHash } from "node:crypto";

const SOURCES = [
  ["dexscreener", "token-profiles/latest/v1", "token_profile"],
  ["dexscreener", "token-boosts/latest/v1", "token_boost"],
  ["dexscreener", "token-boosts/top/v1", "top_token_boost"]
];
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const secret = process.env.CRON_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !supabaseUrl || !serviceKey) return res.status(503).json({ error: "Public signal capture is not configured." });
  if (req.headers.authorization !== "Bearer " + secret) return res.status(401).json({ error: "Unauthorized" });

  const base = new URL(supabaseUrl);
  if (base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co")) return res.status(500).json({ error: "Invalid Supabase project URL." });
  const headers = { authorization: "Bearer " + serviceKey, apikey: serviceKey, "content-type": "application/json" };
  const outcomes = [];
  const rows = [];

  for (let i = 0; i < SOURCES.length; i++) {
    const [source, path, eventType] = SOURCES[i];
    try {
      const response = await fetch("https://api.dexscreener.com/" + path, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const payload = await response.json();
      const items = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
      let added = 0;
      for (const item of items) {
        const chain = String(item?.chainId || item?.chain || "").slice(0, 40);
        const mint = String(item?.tokenAddress || item?.address || "").slice(0, 160);
        if (!mint) continue;
        const fingerprint = hash(item);
        rows.push({
          source,
          source_event_id: eventType + ":" + chain + ":" + mint + ":" + fingerprint,
          chain: chain || null,
          mint,
          symbol: String(item?.symbol || item?.baseToken?.symbol || "").slice(0, 40) || null,
          event_type: eventType,
          occurred_at: item?.updatedAt && Number.isFinite(Date.parse(item.updatedAt)) ? new Date(item.updatedAt).toISOString() : new Date().toISOString(),
          price_usd: Number.isFinite(Number(item?.priceUsd)) && Number(item.priceUsd) >= 0 ? Number(item.priceUsd) : null,
          market_cap_usd: Number.isFinite(Number(item?.marketCap)) && Number(item.marketCap) >= 0 ? Number(item.marketCap) : null,
          liquidity_usd: Number.isFinite(Number(item?.liquidity?.usd)) && Number(item.liquidity.usd) >= 0 ? Number(item.liquidity.usd) : null,
          volume_usd: Number.isFinite(Number(item?.volume?.h24)) && Number(item.volume.h24) >= 0 ? Number(item.volume.h24) : null,
          payload: item,
          payload_sha256: fingerprint,
          visibility: "private"
        });
        added++;
      }
      outcomes.push({ source: path, received: items.length, valid: added, status: "ok" });
    } catch (error) {
      outcomes.push({ source: path, status: "failed", error: String(error?.message || error).slice(0, 180) });
    }
    if (i < SOURCES.length - 1) await pause(1200);
  }

  let stored = 0, duplicates = 0;
  if (rows.length) {
    try {
      const response = await fetch(base.origin + "/rest/v1/mc_research_signals?on_conflict=source,source_event_id", {
        method: "POST",
        headers: { ...headers, prefer: "resolution=ignore-duplicates,return=representation" },
        body: JSON.stringify(rows),
        signal: AbortSignal.timeout(20000)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) return res.status(502).json({ error: "Signal archive write failed.", providers: outcomes, detail: body });
      stored = Array.isArray(body) ? body.length : 0;
      duplicates = rows.length - stored;
    } catch (error) {
      return res.status(502).json({ error: "Signal archive write failed.", providers: outcomes, detail: String(error).slice(0, 180) });
    }
  }

  return res.status(200).json({
    provider_calls: SOURCES.length,
    received: rows.length,
    stored,
    duplicates_ignored: duplicates,
    providers: outcomes,
    stored_as: "private",
    note: "DexScreener discovery/profile/boost observations only. A boost is promotional activity, not proof of organic demand. This is a periodic snapshot, not a live trade stream."
  });
}
