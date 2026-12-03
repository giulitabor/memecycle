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

  // Low-frequency market snapshots are batched into this existing function so the
  // Hobby plan's serverless-function count is not increased.
  const snapshotGroups = new Map();
  for (const row of rows) {
    if (!row.chain || !row.mint) continue;
    if (!snapshotGroups.has(row.chain)) snapshotGroups.set(row.chain, []);
    if (snapshotGroups.get(row.chain).length < 30 && !snapshotGroups.get(row.chain).includes(row.mint)) snapshotGroups.get(row.chain).push(row.mint);
  }
  const snapshotAt = new Date().toISOString();
  const snapshotRows = [], snapshotProviders = [];
  let snapshotCalls = 0;
  for (const [chain, mints] of [...snapshotGroups.entries()].slice(0, 3)) {
    if (!/^[a-z0-9_-]{1,40}$/i.test(chain)) { snapshotProviders.push({chain,status:"skipped_invalid_chain"}); continue; }
    try {
      const url = "https://api.dexscreener.com/tokens/v1/" + encodeURIComponent(chain) + "/" + mints.map(encodeURIComponent).join(",");
      const response = await fetch(url,{headers:{accept:"application/json"},signal:AbortSignal.timeout(12000)});
      snapshotCalls++;
      if(!response.ok) throw new Error("HTTP "+response.status);
      const pairs=await response.json();
      const best=new Map();
      for(const pair of Array.isArray(pairs)?pairs:[]){
        const mint=pair?.baseToken?.address;
        if(!mint)continue;
        const old=best.get(mint);
        if(!old||Number(pair?.liquidity?.usd||0)>Number(old?.liquidity?.usd||0))best.set(mint,pair);
      }
      const val=v=>v==null||v===""||!Number.isFinite(Number(v))||Number(v)<0?null:Number(v);
      for(const [mint,pair] of best)snapshotRows.push({
        chain,mint,observed_at:snapshotAt,source:"dexscreener",pair_address:pair?.pairAddress||null,
        price_usd:val(pair?.priceUsd),liquidity_usd:val(pair?.liquidity?.usd),
        volume_24h_usd:val(pair?.volume?.h24),fdv_usd:val(pair?.fdv),market_cap_usd:val(pair?.marketCap),payload:pair
      });
      snapshotProviders.push({chain,requested_tokens:mints.length,returned_pairs:Array.isArray(pairs)?pairs.length:0,snapshots:best.size,status:"ok"});
    } catch(error) {
      snapshotProviders.push({chain,status:"failed",error:String(error?.message||error).slice(0,140)});
    }
  }
  let snapshotsStored=0;
  if(snapshotRows.length){
    const snapshotWrite=await fetch(base.origin+"/rest/v1/mc_token_market_snapshots?on_conflict=chain,mint,observed_at,source",{
      method:"POST",headers:{...headers,prefer:"resolution=ignore-duplicates,return=representation"},
      body:JSON.stringify(snapshotRows),signal:AbortSignal.timeout(20000)
    });
    const snapshotBody=await snapshotWrite.json().catch(()=>null);
    if(!snapshotWrite.ok)return res.status(502).json({error:"Signal capture completed but market snapshot archive failed.",providers:outcomes,detail:snapshotBody});
    snapshotsStored=Array.isArray(snapshotBody)?snapshotBody.length:0;
  }

  return res.status(200).json({
    provider_calls: SOURCES.length + snapshotCalls,
    snapshots_submitted:snapshotRows.length,
    snapshots_stored:snapshotsStored,
    snapshot_providers:snapshotProviders,
    received: rows.length,
    stored,
    duplicates_ignored: duplicates,
    providers: outcomes,
    stored_as: "private",
    note: "DexScreener discovery/profile/boost observations only. A boost is promotional activity, not proof of organic demand. This is a periodic snapshot, not a live trade stream."
  });
}
