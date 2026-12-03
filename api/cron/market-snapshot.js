export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const secret = process.env.CRON_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !supabaseUrl || !serviceKey) return res.status(503).json({ error: "Market snapshot collector is not configured." });
  if (req.headers.authorization !== "Bearer " + secret) return res.status(401).json({ error: "Unauthorized" });
  const base = new URL(supabaseUrl);
  if (base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co")) return res.status(500).json({ error: "Invalid Supabase project URL." });
  const headers = { authorization: "Bearer " + serviceKey, apikey: serviceKey, "content-type": "application/json" };
  const db = (path, init = {}) => fetch(base.origin + "/rest/v1/" + path, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: AbortSignal.timeout(20000) });
  try {
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    const signalsResponse = await db("mc_research_signals?select=chain,mint,received_at,event_type&received_at=gte." + encodeURIComponent(since) + "&order=received_at.desc&limit=250");
    if (!signalsResponse.ok) throw new Error("Could not read recent discovery signals: HTTP " + signalsResponse.status);
    const signals = await signalsResponse.json();
    const tokens = new Map();
    for (const row of signals) {
      if (!row.chain || !row.mint) continue;
      const key = row.chain + "|" + row.mint;
      if (!tokens.has(key)) tokens.set(key, { chain: row.chain, mint: row.mint });
    }
    const byChain = new Map();
    for (const token of tokens.values()) {
      if (!byChain.has(token.chain)) byChain.set(token.chain, []);
      if (byChain.get(token.chain).length < 30) byChain.get(token.chain).push(token.mint);
    }
    const observedAt = new Date().toISOString();
    const rows = [], providers = [];
    let calls = 0;
    for (const [chain, mints] of [...byChain.entries()].slice(0, 3)) {
      if (!/^[a-z0-9_-]{1,40}$/i.test(chain)) { providers.push({ chain, status: "skipped_invalid_chain" }); continue; }
      try {
        const url = "https://api.dexscreener.com/tokens/v1/" + encodeURIComponent(chain) + "/" + mints.map(encodeURIComponent).join(",");
        const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
        calls++;
        if (!response.ok) throw new Error("HTTP " + response.status);
        const pairs = await response.json();
        const best = new Map();
        for (const pair of Array.isArray(pairs) ? pairs : []) {
          const mint = pair?.baseToken?.address;
          if (!mint) continue;
          const previous = best.get(mint);
          const liquidity = Number(pair?.liquidity?.usd || 0);
          if (!previous || liquidity > Number(previous?.liquidity?.usd || 0)) best.set(mint, pair);
        }
        for (const [mint, pair] of best) {
          const num = value => value == null || value === "" || !Number.isFinite(Number(value)) || Number(value) < 0 ? null : Number(value);
          rows.push({
            chain, mint, observed_at: observedAt, source: "dexscreener",
            pair_address: pair?.pairAddress || null,
            price_usd: num(pair?.priceUsd),
            liquidity_usd: num(pair?.liquidity?.usd),
            volume_24h_usd: num(pair?.volume?.h24),
            fdv_usd: num(pair?.fdv),
            market_cap_usd: num(pair?.marketCap),
            payload: pair
          });
        }
        providers.push({ chain, requested_tokens: mints.length, returned_pairs: Array.isArray(pairs) ? pairs.length : 0, token_snapshots: best.size, status: "ok" });
      } catch (error) {
        providers.push({ chain, status: "failed", error: String(error?.message || error).slice(0, 160) });
      }
    }
    let stored = 0;
    if (rows.length) {
      const write = await db("mc_token_market_snapshots?on_conflict=chain,mint,observed_at,source", {
        method: "POST", headers: { prefer: "resolution=ignore-duplicates,return=representation" }, body: JSON.stringify(rows)
      });
      const body = await write.json().catch(() => null);
      if (!write.ok) throw new Error("Snapshot archive write failed: HTTP " + write.status + " " + JSON.stringify(body).slice(0, 200));
      stored = Array.isArray(body) ? body.length : 0;
    }
    return res.status(200).json({
      provider_calls: calls, tokens_considered: tokens.size, snapshots_submitted: rows.length, snapshots_stored: stored,
      providers, cadence: "daily discovery refresh; not tick data",
      note: "Liquidity changes are calculated only between observed snapshots. Missing pairs or prices remain missing; the endpoint does not infer a price."
    });
  } catch (error) {
    return res.status(502).json({ error: "Market snapshot capture failed.", detail: String(error?.message || error).slice(0, 260) });
  }
}
