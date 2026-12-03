#!/usr/bin/env node
import { createHash } from "node:crypto";

const apiKey = process.env.FOMO_API_KEY;
const ingestUrl = process.env.MEMECYCLE_SIGNAL_URL || "https://memecycle.vercel.app/api/signals/ingest";
const ingestSecret = process.env.SIGNAL_INGEST_SECRET;
if (!apiKey || !ingestSecret) {
  console.error("Set FOMO_API_KEY and SIGNAL_INGEST_SECRET in the local environment. Do not commit them or paste them into chat.");
  process.exit(1);
}
if (typeof WebSocket === "undefined") {
  console.error("This bridge requires Node.js 22+ with the built-in WebSocket global.");
  process.exit(1);
}

const queue = [];
let socket = null, stopping = false, reconnectDelay = 1000, sent = 0, failed = 0;
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const first = (...values) => values.find(v => v != null && String(v).trim() !== "");
const clean = (v, max=180) => v == null ? null : String(v).trim().slice(0,max) || null;

function normalize(message) {
  if (!message || message.type !== "alert") return null;
  const trader = message.trader && typeof message.trader === "object" ? message.trader : {};
  const token = message.token && typeof message.token === "object" ? message.token : {};
  const alertType = String(first(message.alertType,message.eventType,message.kind,"activity")).toLowerCase();
  const side = /buy|swap_buy/.test(alertType) ? "buy" : /sell|swap_sell/.test(alertType) ? "sell" : null;
  const eventId = clean(first(message.eventId,message.id,message.tradeId,message.signature),200) || hash(message);
  const mint = clean(first(token.address,token.mint,token.contractAddress,message.tokenAddress,message.mint),160);
  const occurred = first(message.execTs,message.ts,message.timestamp,message.createdAt) || new Date().toISOString();
  const wallet = clean(first(trader.walletAddress,trader.wallet,trader.address),160);
  return {
    source: "fomo",
    source_event_id: eventId,
    occurred_at: occurred,
    event_type: alertType,
    chain: clean(first(message.chainId,message.chain,token.chainId,token.chain),40),
    mint,
    symbol: clean(first(token.symbol,token.ticker,message.symbol),40),
    side,
    actor_ref: clean(first(trader.handle,trader.username,trader.name),160),
    wallet_address: wallet,
    funder_wallet: clean(first(trader.funderWallet,trader.funder_wallet),160),
    amount_usd: Number.isFinite(Number(first(message.tradeUsd,message.usdValue,message.amountUsd))) ? Number(first(message.tradeUsd,message.usdValue,message.amountUsd)) : null,
    price_usd: Number.isFinite(Number(first(token.priceUsd,message.priceUsd))) ? Number(first(token.priceUsd,message.priceUsd)) : null,
    liquidity_usd: Number.isFinite(Number(first(token.liquidityUsd,token.liquidity?.usd))) ? Number(first(token.liquidityUsd,token.liquidity?.usd)) : null,
    payload: message
  };
}

async function flush() {
  if (!queue.length || stopping) return;
  const batch = queue.splice(0,25);
  try {
    const response = await fetch(ingestUrl,{
      method:"POST",
      headers:{authorization:"Bearer "+ingestSecret,"content-type":"application/json"},
      body:JSON.stringify({events:batch}),
      signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      const detail = await response.text().catch(()=> "");
      throw new Error("ingest HTTP "+response.status+" "+detail.slice(0,160));
    }
    const result = await response.json().catch(()=>({}));
    sent += Number(result.accepted || 0);
    if (result.wallet_activity_accepted) console.log("Forwarded",result.accepted,"alerts;",result.wallet_activity_accepted,"wallet events");
  } catch (error) {
    failed += batch.length;
    queue.unshift(...batch);
    if (queue.length > 1000) queue.length = 1000;
    console.error("MEMECYCLE ingest failed; retained queued events:",String(error.message||error));
  }
}

function connect() {
  if (stopping) return;
  const url = "wss://api.fomoapi.io/ws/alerts?key="+encodeURIComponent(apiKey);
  socket = new WebSocket(url);
  socket.addEventListener("open",()=>{
    reconnectDelay=1000;
    console.log("Connected to FOMO app-feed stream. Forwarding to MEMECYCLE; no trading actions are enabled.");
  });
  socket.addEventListener("message",event=>{
    try {
      const message=JSON.parse(String(event.data));
      const normalized=normalize(message);
      if(normalized)queue.push(normalized);
    } catch {}
  });
  socket.addEventListener("error",()=>console.error("FOMO stream reported a connection error."));
  socket.addEventListener("close",()=>{
    if(stopping)return;
    const delay=reconnectDelay;
    reconnectDelay=Math.min(reconnectDelay*2,60000);
    console.warn("FOMO stream closed; reconnecting in",delay/1000,"seconds.");
    setTimeout(connect,delay);
  });
}

const flushTimer=setInterval(flush,1000);
connect();
function shutdown(){
  if(stopping)return;
  stopping=true;
  clearInterval(flushTimer);
  try{socket?.close();}catch{}
  console.log("Bridge stopped. Accepted alerts:",sent,"queued/retry failures:",failed);
  process.exit(0);
}
process.on("SIGINT",shutdown);
process.on("SIGTERM",shutdown);
