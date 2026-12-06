const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SOLANA_RPC_URL = Deno.env.get("SOLANA_RPC_URL") || "https://api.mainnet-beta.solana.com";
const BINANCE_SPOT = "https://data-api.binance.vision";
const BINANCE_FUTURES = "https://fapi.binance.com";
const YAHOO = "https://query1.finance.yahoo.com";
const DEXSCREENER = "https://api.dexscreener.com";
const CRYPTOCOM = "https://api.crypto.com/exchange/v1/public";
const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PUMPSWAP_PROGRAM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";

const now = () => new Date().toISOString();
async function mapLimit<T>(items:T[],limit:number,fn:(item:T)=>Promise<any>){const out:any[]=[];for(let i=0;i<items.length;i+=limit){out.push(...await Promise.all(items.slice(i,i+limit).map(fn)));}return out;}
const num = (v:any) => v===null || v===undefined || v==="" || !Number.isFinite(Number(v)) ? null : Number(v);
const iso = (ms:any) => Number.isFinite(Number(ms)) && Number(ms)>0 ? new Date(Number(ms)).toISOString() : null;
const json = (v:any) => JSON.stringify(v ?? null);
async function sha(v:any) {
  const bytes = new TextEncoder().encode(json(v));
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
}
function response(body:any,status=200){return new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});}
async function rpc(name:string,args:any={}) {
  const headers:Record<string,string>={"content-type":"application/json","apikey":SERVICE_ROLE_KEY,"content-profile":"public","accept-profile":"public"};
  if(!SERVICE_ROLE_KEY.startsWith("sb_secret_")) headers.authorization=`Bearer ${SERVICE_ROLE_KEY}`;
  const r=await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`,{method:"POST",headers,body:json(args),signal:AbortSignal.timeout(18000)});
  const body=await r.text();if(!r.ok)throw new Error(`rpc_${name}_${r.status}: ${body.slice(0,500)}`);return body?JSON.parse(body):null;
}
async function rest(path:string,schema="public") {
  const headers:Record<string,string>={"apikey":SERVICE_ROLE_KEY,"accept-profile":schema,"content-profile":schema};
  if(!SERVICE_ROLE_KEY.startsWith("sb_secret_"))headers.authorization=`Bearer ${SERVICE_ROLE_KEY}`;
  const r=await fetch(`${SUPABASE_URL}/rest/v1/${path}`,{headers,signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error(`rest_${schema}_${r.status}: ${(await r.text()).slice(0,300)}`);
  return await r.json();
}
async function get(url:string) {
  const r=await fetch(url,{headers:{accept:"application/json","user-agent":"MEMECYCLE-MarketData/1.0"},signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw new Error(`http_${r.status}_${new URL(url).hostname}`);
  return await r.json();
}
async function solana(method:string,params:any[]) {
  const r=await fetch(SOLANA_RPC_URL,{method:"POST",headers:{"content-type":"application/json"},body:json({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(12000)});
  const j=await r.json();if(!r.ok||j.error)throw new Error(j.error?.message||`solana_rpc_${r.status}`);return j.result;
}
const observations:any[]=[],candles:any[]=[],orderbooks:any[]=[],pools:any[]=[],authorities:any[]=[],trades:any[]=[];
const tradeCursors=new Map<string,any>();
const tradeCursorUpdates:any[]=[];
const errors:any[]=[];
let jupiterQuoteStatus:any={tokens:0,requests:0,executed:false};
async function addObservation(x:any) {
  observations.push({...x,payload_sha256:await sha(x.raw)});
}
async function addOrderbook(x:any) {
  orderbooks.push({...x,payload_sha256:await sha(x.raw)});
}
async function addPool(x:any) {
  pools.push({...x,payload_sha256:await sha(x.raw)});
}
async function addTrade(x:any) {
  trades.push({...x,payload_sha256:await sha(x.raw)});
}
function scaledDecimal(raw:any,decimals:any) {
  if(raw===null||raw===undefined)return null;
  try{
    const d=Math.max(0,Math.min(18,Number(decimals||0)));
    const signed=BigInt(String(raw)),negative=signed<0n,n=negative?-signed:signed,scale=10n**BigInt(d);
    const whole=n/scale,frac=(n%scale).toString().padStart(d,"0").replace(/0+$/,"");
    const value=frac?`${whole}.${frac}`:String(whole);
    return negative?"-"+value:value;
  }catch{return null;}
}
async function binanceSpot(symbol:string) {
  const key=`binance:spot:${symbol}`;
  const cursor=tradeCursors.get(symbol);
  const aggUrl=`${BINANCE_SPOT}/api/v3/aggTrades?symbol=${symbol}&limit=1000${cursor?.bootstrapped&&cursor?.next_from_id!=null?`&fromId=${cursor.next_from_id}`:""}`;
  const [book,ticker,depth,aggTrades]=await Promise.all([
    get(`${BINANCE_SPOT}/api/v3/ticker/bookTicker?symbol=${symbol}`),
    get(`${BINANCE_SPOT}/api/v3/ticker/24hr?symbol=${symbol}`),
    get(`${BINANCE_SPOT}/api/v3/depth?symbol=${symbol}&limit=20`),
    get(aggUrl)
  ]);
  const bid=num(book.bidPrice),ask=num(book.askPrice);
  await addObservation({provider:"Binance Spot Market Data",provider_endpoint:"/api/v3/ticker/bookTicker",source_url:`${BINANCE_SPOT}/api/v3/ticker/bookTicker?symbol=${symbol}`,instrument_key:key,market_type:"spot",quote_asset:"USDT",observation_type:"quote",event_at:null,provider_event_at:null,delay_status:"unknown",observed_lag_ms:null,bid,ask,last_price:null,price:null,raw:{book,ticker}});
  await addObservation({provider:"Binance Spot Market Data",provider_endpoint:"/api/v3/ticker/24hr",source_url:`${BINANCE_SPOT}/api/v3/ticker/24hr?symbol=${symbol}`,instrument_key:key,market_type:"spot",quote_asset:"USDT",observation_type:"ticker",event_at:null,provider_event_at:null,delay_status:"unknown",observed_lag_ms:null,last_price:num(ticker.lastPrice),price:num(ticker.lastPrice),volume_24h:num(ticker.volume),raw:ticker});
  const bids=depth.bids||[],asks=depth.asks||[];
  await addOrderbook({provider:"Binance Spot Market Data",source_url:`${BINANCE_SPOT}/api/v3/depth?symbol=${symbol}&limit=20`,instrument_key:key,market_type:"spot",observed_at:null,update_id:String(depth.lastUpdateId),bids,asks,best_bid:bid,best_ask:ask,bid_depth_quote:bids.reduce((v:any,l:any[])=>v+Number(l[0])*Number(l[1]),0),ask_depth_quote:asks.reduce((v:any,l:any[])=>v+Number(l[0])*Number(l[1]),0),delay_status:"unknown",raw:depth});
  for(const t of aggTrades||[]){
    const price=num(t.p),qty=num(t.q),id=String(t.a);
    const raw={...t,symbol,source:"Binance Spot aggregate trades"};
    await addTrade({provider:"Binance Spot Market Data",chain:null,venue:"Binance Spot",instrument_key:key,trade_id:id,signature:null,event_index:null,pool_address:null,base_mint:null,quote_mint:null,side:t.m?"sell":"buy",event_at:iso(t.T),slot:null,price,base_quantity:qty,quote_quantity:price!==null&&qty!==null?price*qty:null,quote_asset:symbol.endsWith("USDT")?"USDT":null,buyer_is_maker:Boolean(t.m),source_url:aggUrl,raw});
  }
  const nextId=aggTrades?.length?Number(aggTrades[aggTrades.length-1].a)+1:cursor?.next_from_id??null;
  tradeCursorUpdates.push({instrument_key:key,next_from_id:nextId,bootstrapped:true});
}
async function binanceFutures(symbol:string,includeHistory:boolean) {
  const key=`binance:um:${symbol}`;
  const [premium,oi,depth]=await Promise.all([
    get(`${BINANCE_FUTURES}/fapi/v1/premiumIndex?symbol=${symbol}`),
    get(`${BINANCE_FUTURES}/fapi/v1/openInterest?symbol=${symbol}`),
    get(`${BINANCE_FUTURES}/fapi/v1/depth?symbol=${symbol}&limit=20`)
  ]);
  const ts=num(premium.time),mark=num(premium.markPrice),index=num(premium.indexPrice);
  await addObservation({provider:"Binance USD-M Futures",provider_endpoint:"/fapi/v1/premiumIndex",source_url:`${BINANCE_FUTURES}/fapi/v1/premiumIndex?symbol=${symbol}`,instrument_key:key,market_type:"perpetual",quote_asset:"USDT",observation_type:"mark_price",event_at:iso(ts),provider_event_at:iso(ts),delay_status:"exchange_timestamped",observed_lag_ms:ts?Date.now()-ts:null,mark_price:mark,index_price:index,basis:mark!==null&&index!==null?mark-index:null,funding_rate:num(premium.lastFundingRate),raw:premium});
  const oiTs=num(oi.time);
  await addObservation({provider:"Binance USD-M Futures",provider_endpoint:"/fapi/v1/openInterest",source_url:`${BINANCE_FUTURES}/fapi/v1/openInterest?symbol=${symbol}`,instrument_key:key,market_type:"perpetual",quote_asset:"USDT",observation_type:"open_interest",event_at:iso(oiTs),provider_event_at:iso(oiTs),delay_status:"exchange_timestamped",observed_lag_ms:oiTs?Date.now()-oiTs:null,open_interest:num(oi.openInterest),raw:oi});
  const bids=depth.bids||[],asks=depth.asks||[];
  await addOrderbook({provider:"Binance USD-M Futures",source_url:`${BINANCE_FUTURES}/fapi/v1/depth?symbol=${symbol}&limit=20`,instrument_key:key,market_type:"perpetual",observed_at:iso(depth.T||depth.E),update_id:String(depth.lastUpdateId),bids,asks,best_bid:num(bids[0]?.[0]),best_ask:num(asks[0]?.[0]),bid_depth_quote:bids.reduce((v:any,l:any[])=>v+Number(l[0])*Number(l[1]),0),ask_depth_quote:asks.reduce((v:any,l:any[])=>v+Number(l[0])*Number(l[1]),0),delay_status:"exchange_timestamped",raw:depth});
  if(includeHistory){
    const [funding,oiHist]=await Promise.all([
      get(`${BINANCE_FUTURES}/fapi/v1/fundingRate?symbol=${symbol}&limit=100`),
      get(`${BINANCE_FUTURES}/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=500`)
    ]);
    for(const f of funding||[]){
      const t=num(f.fundingTime);
      await addObservation({provider:"Binance USD-M Futures",provider_endpoint:"/fapi/v1/fundingRate",source_url:`${BINANCE_FUTURES}/fapi/v1/fundingRate?symbol=${symbol}&limit=100`,instrument_key:key,market_type:"perpetual",quote_asset:"USDT",observation_type:"funding_rate",event_at:iso(t),provider_event_at:iso(t),delay_status:"exchange_timestamped",observed_lag_ms:t?Date.now()-t:null,funding_rate:num(f.fundingRate),mark_price:num(f.markPrice),raw:f});
    }
    for(const h of oiHist||[]){
      const t=num(h.timestamp);
      await addObservation({provider:"Binance USD-M Futures",provider_endpoint:"/futures/data/openInterestHist",source_url:`${BINANCE_FUTURES}/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=500`,instrument_key:key,market_type:"perpetual",quote_asset:"USDT",observation_type:"open_interest",event_at:iso(t),provider_event_at:iso(t),delay_status:"exchange_timestamped",observed_lag_ms:t?Date.now()-t:null,open_interest:num(h.sumOpenInterest),raw:h});
    }
  }
}
async function yahooHistory(symbol:string) {
  const key=`yahoo:${symbol}`,end=Math.floor(Date.now()/1000),start=end-365*86400;
  const url=`${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${start}&period2=${end}&interval=1d&events=history`;
  const data=await get(url),result=data?.chart?.result?.[0];
  if(!result)throw new Error(`yahoo_no_chart_data_${symbol}`);
  const q=result.indicators?.quote?.[0]||{},ts=result.timestamp||[];
  for(let i=0;i<ts.length;i++){
    const o=num(q.open?.[i]),h=num(q.high?.[i]),l=num(q.low?.[i]),c=num(q.close?.[i]),v=num(q.volume?.[i]);
    if([o,h,l,c,v].some(x=>x===null))continue;
    candles.push({provider:"Yahoo Finance Chart",source_url:url,instrument_key:key,venue:"Yahoo Finance",market_type:"commodity_or_index",timeframe:"1d",open_at:iso(ts[i]*1000),close_at:iso((ts[i]+86400)*1000),open:o,high:h,low:l,close:c,volume:v,quote_volume:null,trade_count:null,delay_status:"delayed_or_unknown",raw:{symbol,provider_timestamp:ts[i],open:o,high:h,low:l,close:c,volume:v}});
  }
  const meta=result.meta||{},regularTime=num(meta.regularMarketTime);
  const last=num(meta.regularMarketPrice);
  await addObservation({provider:"Yahoo Finance Chart",provider_endpoint:"/v8/finance/chart/{symbol}",source_url:url,instrument_key:key,market_type:"commodity_or_index",quote_asset:"USD",observation_type:"ticker",event_at:iso(regularTime?regularTime*1000:null),provider_event_at:iso(regularTime?regularTime*1000:null),delay_status:"delayed_or_unknown",observed_lag_ms:regularTime?Date.now()-regularTime*1000:null,last_price:last,price:last,raw:{meta,chart_timestamp_count:ts.length}});
}
async function binanceCandlePage(c:any) {
  const symbol=c.instrument_key.split(":").pop();
  const isFuture=c.provider==="binance_futures";
  const base=isFuture?BINANCE_FUTURES:BINANCE_SPOT;
  const endpoint=isFuture?"/fapi/v1/klines":"/api/v3/klines";
  const url=`${base}${endpoint}?symbol=${symbol}&interval=${c.timeframe}&startTime=${c.next_start_ms}&limit=1000`;
  const rows=await get(url);
  for(const k of rows||[]){
    candles.push({provider:isFuture?"Binance USD-M Futures":"Binance Spot Market Data",source_url:url,instrument_key:c.instrument_key,venue:isFuture?"Binance Futures":"Binance Spot",market_type:c.market_type,timeframe:c.timeframe,open_at:iso(k[0]),close_at:iso(k[6]),open:num(k[1]),high:num(k[2]),low:num(k[3]),close:num(k[4]),volume:num(k[5]),quote_volume:num(k[7]),trade_count:num(k[8]),delay_status:"exchange_timestamped",raw:k});
  }
  const next=rows?.length?Number(rows[rows.length-1][0])+3600000:Number(c.next_start_ms);
  return {provider:c.provider,instrument:c.instrument_key,timeframe:c.timeframe,rows:rows?.length||0,next_start_ms:next};
}
async function jupiterRouteQuotes(recent:any[]) {
  const tokens=[...new Map((recent||[]).filter((t:any)=>t.token_mint&&Number.isFinite(Number(t.token_decimals))).map((t:any)=>[t.token_mint,{mint:t.token_mint,decimals:Number(t.token_decimals)}])).values()].slice(0,1);
  const solMint="So11111111111111111111111111111111111111112";
  let requestCount=0;
  for(const token of tokens){
    for(const side of ["buy","sell"]){
      if(requestCount>0)await new Promise(resolve=>setTimeout(resolve,2100));
      const inputMint=side==="buy"?solMint:token.mint;
      const outputMint=side==="buy"?token.mint:solMint;
      const amount=side==="buy"?"100000000":String(10n**BigInt(token.decimals));
      const params=new URLSearchParams({inputMint,outputMint,amount});
      const url=`https://api.jup.ag/swap/v2/order?${params.toString()}`;
      try{
        const quote=await get(url);
        if(!quote?.inAmount||!quote?.outAmount)throw new Error(quote?.error||"quote_missing_amounts");
        const inQty=Number(scaledDecimal(quote.inAmount,side==="buy"?9:token.decimals));
        const outQty=Number(scaledDecimal(quote.outAmount,side==="buy"?token.decimals:9));
        if(!Number.isFinite(inQty)||!Number.isFinite(outQty)||inQty<=0||outQty<=0)throw new Error("invalid_quote_amounts");
        const impliedPrice=side==="buy"?inQty/outQty:outQty/inQty;
        const raw={...quote,side,inputMint,outputMint,inputAmountRaw:String(quote.inAmount),outputAmountRaw:String(quote.outAmount),
          quote_source:"Jupiter Swap API v2 /order",quote_only:true,transaction_not_requested:true,execution_performed:false,retrieved_at:now()};
        await addObservation({provider:"Jupiter Swap API v2",provider_endpoint:`/swap/v2/order:${side}`,source_url:url,instrument_key:`solana:token:${token.mint}`,market_type:"dex_aggregated_route",quote_asset:"SOL",observation_type:"quote",event_at:null,provider_event_at:null,delay_status:"unknown",observed_lag_ms:null,bid:side==="sell"?impliedPrice:null,ask:side==="buy"?impliedPrice:null,price:impliedPrice,raw});
      }catch(e){errors.push({provider:"Jupiter Swap API v2",mint:token.mint,side,error:String((e as any)?.message||e).slice(0,220)});}
      requestCount++;
    }
  }
  return {tokens:tokens.length,requests:requestCount,rate_limit_policy:"keyless 0.5 requests/second; 2.1s spacing",executed:false};
}
async function dexScreenerAndAuthorities() {
  const recent=await rpc("mc_market_data_recent_trades",{p_limit:150});
  jupiterQuoteStatus=await jupiterRouteQuotes(recent);
  const mints:string[]=[...new Set<string>((recent||[]).map((x:any)=>String(x.token_mint||"")).filter((mint:string)=>mint.length>0))].slice(0,10);
  await mapLimit(mints,4,async mint=>{
    try{
      const url=`${DEXSCREENER}/token-pairs/v1/solana/${encodeURIComponent(mint)}`;
      const pairs=await get(url);
      for(const pair of (Array.isArray(pairs)?pairs:[]).slice(0,5)){
        const pairAddress=pair.pairAddress;if(!pairAddress)continue;
        const raw={...pair,token_mint_requested:mint,pair_created_at:pair.pairCreatedAt||null,retrieved_at:now()};
        await addPool({provider:"DexScreener",source_url:url,chain:"solana",venue:pair.dexId||null,pool_address:pairAddress,base_mint:pair.baseToken?.address||null,quote_mint:pair.quoteToken?.address||null,observed_at:null,price_usd:num(pair.priceUsd),liquidity_usd:num(pair.liquidity?.usd),base_reserve:null,quote_reserve:null,volume_24h_usd:num(pair.volume?.h24),buys_24h:num(pair.txns?.h24?.buys),sells_24h:num(pair.txns?.h24?.sells),reserve_source:null,raw});
        await addObservation({provider:"DexScreener",provider_endpoint:"/token-pairs/v1/solana/{tokenAddress}",source_url:url,instrument_key:`solana:token:${mint}`,market_type:"dex_spot",quote_asset:"USD",observation_type:"pool_market",event_at:null,provider_event_at:null,delay_status:"delayed_or_unknown",observed_lag_ms:null,price:num(pair.priceUsd),liquidity_usd:num(pair.liquidity?.usd),volume_24h:num(pair.volume?.h24),raw});
      }
    }catch(e){errors.push({provider:"DexScreener",mint,error:String((e as any)?.message||e).slice(0,200)});}
  });
  await mapLimit(mints,5,async mint=>{
    try{
      const account=await solana("getAccountInfo",[mint,{encoding:"jsonParsed",commitment:"confirmed"}]);
      const value=account?.value,info=value?.data?.parsed?.info;
      if(!value||!info)return;
      const raw={account:value,parsed:info};
      authorities.push({chain:"solana",mint_address:mint,token_program:value.owner||null,decimals:num(info.decimals),supply_raw:num(info.supply),mint_authority:info.mintAuthority||null,freeze_authority:info.freezeAuthority||null,is_initialized:info.isInitialized??null,provider:"Solana Mainnet RPC",source_url:"Solana JSON-RPC getAccountInfo encoding=jsonParsed",observed_at:now(),raw,payload_sha256:await sha(raw)});
    }catch(e){errors.push({provider:"Solana RPC getAccountInfo",mint,error:String((e as any)?.message||e).slice(0,200)});}
  });
  for(const t of recent||[]){
    const rawTrade={source:"decoded_trades",signature:t.signature,event_index:t.event_index,slot:t.slot,block_time:t.block_time,side:t.side,token_amount_raw:t.token_amount_raw,quote_amount_raw:t.quote_amount_raw};
    const tokenQty=scaledDecimal(t.token_amount_raw,t.token_decimals);
    const quoteQty=scaledDecimal(t.quote_amount_raw,t.quote_decimals);
    await addTrade({provider:"Solana Mainnet RPC (Pump.fun/PumpSwap IDL events)",chain:"solana",venue:t.venue,instrument_key:`solana:token:${t.token_mint}`,trade_id:`${t.signature}:${t.event_index??0}`,signature:t.signature,event_index:t.event_index,pool_address:t.pool,base_mint:t.token_mint,quote_mint:t.quote_mint,side:["buy","sell"].includes(t.side)?t.side:"unknown",event_at:t.block_time,slot:t.slot,price:num(t.price_sol),base_quantity:tokenQty,quote_quantity:quoteQty,quote_asset:t.quote_mint,buyer_is_maker:null,source_url:"Solana RPC getTransaction; Pump.fun/PumpSwap official IDL events",raw:rawTrade});
    if(!t.pool||t.virtual_token_reserves==null||t.virtual_quote_reserves==null)continue;
    const raw={source:"decoded_trades",signature:t.signature,virtual_token_reserves:t.virtual_token_reserves,virtual_quote_reserves:t.virtual_quote_reserves};
    await addPool({provider:"Solana Mainnet RPC (decoded program event)",source_url:"Solana RPC getTransaction; Pump.fun/PumpSwap official IDL event",chain:"solana",venue:t.venue,pool_address:t.pool,base_mint:t.token_mint,quote_mint:t.quote_mint,observed_at:t.block_time,price_usd:null,liquidity_usd:null,base_reserve:scaledDecimal(t.virtual_token_reserves,t.token_decimals),quote_reserve:scaledDecimal(t.virtual_quote_reserves,t.quote_decimals),volume_24h_usd:null,buys_24h:null,sells_24h:null,reserve_source:"onchain_virtual_reserves_from_decoded_event",raw});
  }
}
async function captureLiquidations(windowMs=8000) {
  const url="wss://fstream.binance.com/market/ws/!forceOrder@arr";
  const started=Date.now();
  await new Promise<void>((resolve)=>{
    let settled=false;
    const finish=()=>{if(settled)return;settled=true;try{ws.close();}catch{};resolve();};
    let ws:WebSocket;
    try{ws=new WebSocket(url);}catch(e){errors.push({provider:"Binance USD-M liquidation stream",error:String((e as any)?.message||e).slice(0,200)});resolve();return;}
    const timer=setTimeout(finish,windowMs);
    ws.onmessage=async(event)=>{
      try{
        const payload=JSON.parse(String(event.data));
        const msg=payload.data||payload,order=msg.o||{};
        if(msg.e!=="forceOrder"||!order.s)return;
        const eventTime=num(msg.E),tradeTime=num(order.T);
        const raw={...msg,stream_source:"Binance USD-M !forceOrder@arr",sample_window_started_at:new Date(started).toISOString()};
        await addObservation({provider:"Binance USD-M Futures",provider_endpoint:"WebSocket !forceOrder@arr",source_url:url,instrument_key:`binance:um:${order.s}`,market_type:"perpetual",quote_asset:"USDT",observation_type:"liquidation",event_at:iso(eventTime),provider_event_at:iso(tradeTime),delay_status:"exchange_timestamped",observed_lag_ms:eventTime?Date.now()-eventTime:null,last_price:num(order.ap||order.p),raw});
      }catch(e){errors.push({provider:"Binance USD-M liquidation stream",error:String((e as any)?.message||e).slice(0,200)});}
    };
    ws.onerror=()=>{errors.push({provider:"Binance USD-M liquidation stream",error:"websocket_error"});clearTimeout(timer);finish();};
    ws.onclose=()=>{clearTimeout(timer);finish();};
    ws.onopen=()=>{};
  });
  return {window_ms:Date.now()-started,observations:observations.filter(x=>x.observation_type==="liquidation").length};
}

async function pumpDataLargeTrades(){
  const cursor=await rpc("mc_pumpdata_get_cursor",{p_feed:"large_trades"});
  const initialSince=Number(cursor?.next_since||Math.floor(Date.now()/1000)-3600);
  let since=initialSince,keptSince:number|null=null,received=0,pages=0,error:string|null=null;
  for(;pages<3;pages++){
    const url=`https://pumpdata.fun/trades/large.json?since=${since}&min_usd=1000`;
    const payload=await get(url);
    const kept=payload?.kept_since?Math.floor(Date.parse(payload.kept_since)/1000):null;
    if(kept!==null&&Number.isFinite(kept))keptSince=kept;
    for(const t of (Array.isArray(payload?.trades)?payload.trades:[])){
      const mint=String(t?.mint||"");
      const ts=num(t?.ts)??(t?.at?Math.floor(Date.parse(t.at)/1000):null);
      if(!mint||ts===null||!["buy","sell"].includes(String(t?.side||"")))continue;
      const stable={slot:t.slot,ts,wallet:t.wallet,mint,side:t.side,sol:t.sol,usd:t.usd,venue:t.venue};
      const tradeId=await sha(stable);
      const raw={...t,provider:"PumpData",provider_endpoint:"/trades/large.json",minimum_usd:1000,retrieved_at:now()};
      await addTrade({provider:"PumpData Large Trade Feed",chain:"solana",venue:t.venue||null,instrument_key:`solana:token:${mint}`,trade_id:tradeId,signature:null,event_index:null,pool_address:null,base_mint:mint,quote_mint:"So11111111111111111111111111111111111111112",side:t.side,event_at:new Date(ts*1000).toISOString(),slot:num(t.slot),price:null,base_quantity:null,quote_quantity:num(t.sol),quote_asset:"SOL",buyer_is_maker:null,source_url:url,raw});
      received++;
    }
    const next=num(payload?.next_since);
    const previous=since;
    if(next!==null&&next>since)since=next;
    if(!payload?.more)break;
    if(next===null||next<=previous){error="non_advancing_provider_cursor";break;}
  }
  const gapSeconds=keptSince!==null&&keptSince>initialSince?keptSince-initialSince:0;
  if(gapSeconds>0)error=`provider_retention_gap_seconds:${gapSeconds}`;
  return {feed:"PumpData",pages:pages+1,trades:received,next_since:since,kept_since:keptSince,retention_gap_seconds:gapSeconds,error};
}

async function cryptoComMarketData(){
  const call=async(path:string)=>{
    const body=await get(CRYPTOCOM+"/"+path);
    if(String(body?.code)!=="0")throw new Error("crypto_com_"+path+"_code_"+String(body?.code||"unknown"));
    return body?.result?.data??[];
  };
  const [all,tickers]=await Promise.all([call("get-instruments"),call("get-tickers")]);
  const eligible=all.filter((x:any)=>{
    const k=String(x.inst_type||"").toUpperCase();
    const digital=!x.product_type||String(x.product_type).toUpperCase()==="DIGITAL_CURRENCIES";
    return digital&&(["CCY_PAIR","SPOT","PERPETUAL_SWAP","FUTURE","FUTURES"].includes(k)||/PERP|FUTURE/.test(String(x.symbol||"")));
  });
  const tickerMap=new Map(tickers.map((x:any)=>[x.i,x]));
  const registry=eligible.map((x:any)=>{
    const kind=String(x.inst_type||"").toUpperCase();
    const derivative=kind!=="CCY_PAIR"&&kind!=="SPOT";
    const contract=derivative?(kind.includes("PERPETUAL")?"perpetual":"future"):"spot";
    const base=String(x.base_ccy||"").toUpperCase(),quote=String(x.quote_ccy||"").toUpperCase(),symbol=String(x.symbol||"");
    return {instrument_key:"cryptocom:"+contract+":"+symbol,asset_class:derivative?"crypto_derivative":"crypto",base_asset:base||null,quote_asset:quote||null,
      canonical_name:x.display_name||[base,quote].filter(Boolean).join(" / "),exchange_symbol:symbol,contract_type:contract,
      metadata:{provider:"Crypto.com Exchange",inst_type:x.inst_type,product_type:x.product_type||null,tradable:x.tradable===true,
        price_tick_size:x.price_tick_size||null,qty_tick_size:x.qty_tick_size||null,quantity_decimals:x.quantity_decimals??null,
        quote_decimals:x.quote_decimals??null,max_leverage:x.max_leverage||null,expiry_timestamp_ms:x.expiry_timestamp_ms||null,
        underlying_symbol:x.underlying_symbol||null,raw_instrument:x}};
  });
  const upserted=await rpc("mc_crypto_com_upsert_instruments",{p_instruments:registry});
  for(const i of registry){
    const t:any=tickerMap.get(i.exchange_symbol);if(!t)continue;
    const event=iso(t.t),raw={...t,contract_type:i.contract_type,provider:"Crypto.com Exchange"};
    await addObservation({provider:"Crypto.com Exchange",provider_endpoint:"public/get-tickers",source_url:CRYPTOCOM+"/get-tickers",
      instrument_key:i.instrument_key,market_type:i.contract_type,quote_asset:i.quote_asset,observation_type:"ticker",
      event_at:event,provider_event_at:event,delay_status:"exchange_timestamped",observed_lag_ms:event?Math.max(0,Date.now()-Date.parse(event)):null,
      bid:num(t.b),ask:num(t.k),last_price:num(t.a),price:num(t.a),volume_24h:num(t.v),raw});
  }
  const ranked=registry.map((i:any)=>({i,t:tickerMap.get(i.exchange_symbol)}))
    .filter((x:any)=>x.t&&["spot","perpetual"].includes(x.i.contract_type))
    .sort((a:any,b:any)=>(num(b.t.vv)||0)-(num(a.t.vv)||0));
  const selected=[...ranked.filter((x:any)=>x.i.contract_type==="spot").slice(0,4),
                  ...ranked.filter((x:any)=>x.i.contract_type==="perpetual").slice(0,4)];
  const detailErrors:any[]=[];
  await mapLimit(selected,3,async (entry:any)=>{
    const i=entry.i,symbol=encodeURIComponent(i.exchange_symbol),kind=i.contract_type;
    const jobs=await Promise.allSettled([
      call("get-candlestick?instrument_name="+symbol+"&timeframe=1h&count=50"),
      call("get-book?instrument_name="+symbol+"&depth=10"),
      call("get-trades?instrument_name="+symbol+"&count=50")
    ]);
    const candleJob:any=jobs[0],bookJob:any=jobs[1],tradeJob:any=jobs[2];
    if(candleJob.status==="fulfilled"){
      for(const row of candleJob.value||[]){
        candles.push({provider:"Crypto.com Exchange",source_url:CRYPTOCOM+"/get-candlestick?instrument_name="+symbol+"&timeframe=1h&count=50",
          instrument_key:i.instrument_key,venue:"Crypto.com Exchange",market_type:kind,timeframe:"1h",open_at:iso(row.t),close_at:null,
          open:num(row.o),high:num(row.h),low:num(row.l),close:num(row.c),volume:num(row.v),quote_volume:null,trade_count:null,
          delay_status:"exchange_timestamped",raw:{...row,instrument_name:i.exchange_symbol}});
      }
    }else detailErrors.push({instrument:i.exchange_symbol,endpoint:"candlestick",error:String(candleJob.reason?.message||candleJob.reason).slice(0,180)});
    if(bookJob.status==="fulfilled"){
      const row=Array.isArray(bookJob.value)?bookJob.value[0]:bookJob.value;
      if(row){
        const bids=row.bids||[],asks=row.asks||[];
        await addOrderbook({provider:"Crypto.com Exchange",source_url:CRYPTOCOM+"/get-book?instrument_name="+symbol+"&depth=10",
          instrument_key:i.instrument_key,market_type:kind,observed_at:iso(row.t),update_id:row.u?String(row.u):null,bids,asks,
          best_bid:bids.length?num(bids[0][0]):null,best_ask:asks.length?num(asks[0][0]):null,
          bid_depth_quote:bids.reduce((sum:number,l:any[])=>sum+(num(l[0])||0)*(num(l[1])||0),0),
          ask_depth_quote:asks.reduce((sum:number,l:any[])=>sum+(num(l[0])||0)*(num(l[1])||0),0),
          delay_status:"exchange_timestamped",raw:{...row,instrument_name:i.exchange_symbol}});
      }
    }else detailErrors.push({instrument:i.exchange_symbol,endpoint:"book",error:String(bookJob.reason?.message||bookJob.reason).slice(0,180)});
    if(tradeJob.status==="fulfilled"){
      for(const t of tradeJob.value||[]){
        const price=num(t.p),qty=num(t.q);if(price===null||qty===null||price<=0)continue;
        const id=String(t.d||t.m||[t.t,t.p,t.q,t.s].join("-"));
        const raw={...t,instrument_name:i.exchange_symbol,contract_type:kind};
        await addTrade({provider:"Crypto.com Exchange",chain:null,venue:"Crypto.com "+kind,instrument_key:i.instrument_key,
          trade_id:id,signature:null,event_index:null,pool_address:null,base_mint:null,quote_mint:null,
          side:String(t.s||"unknown").toLowerCase(),event_at:iso(t.t),slot:null,price,base_quantity:qty,
          quote_quantity:price*qty,quote_asset:i.quote_asset,buyer_is_maker:null,
          source_url:CRYPTOCOM+"/get-trades?instrument_name="+symbol+"&count=50",raw});
      }
    }else detailErrors.push({instrument:i.exchange_symbol,endpoint:"trades",error:String(tradeJob.reason?.message||tradeJob.reason).slice(0,180)});
  });
  return {status:detailErrors.length?"partial":"success",provider_instruments:all.length,eligible_instruments:registry.length,
    instruments_upserted:upserted,tickers_received:tickers.length,spot:registry.filter((x:any)=>x.contract_type==="spot").length,
    perpetual:registry.filter((x:any)=>x.contract_type==="perpetual").length,selected_for_detail: selected.length,
    detail_errors:detailErrors,synthetic_data:false};
}

Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return response({ok:true});
 if(req.method!=="POST")return response({ok:false,error:"method_not_allowed"},405);
 const started=now();
 try{
  const secret=await rpc("trench_worker_get_secrets",{});
  if(!secret?.ingest_secret||req.headers.get("x-trench-worker-secret")!==secret.ingest_secret)return response({ok:false,error:"unauthorized"},401);
  let cryptoComStatus:any={status:"not_run"};
  try{cryptoComStatus=await cryptoComMarketData();}catch(e){const error=String((e as any)?.message||e).slice(0,240);errors.push({provider:"Crypto.com Exchange",error});cryptoComStatus={status:"error",error};}
  const claimedTradeCursors=await rpc("mc_market_data_claim_trade_cursors",{p_limit:5});
  for(const c of claimedTradeCursors||[])tradeCursors.set(c.exchange_symbol,c);
  const symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT","XRPUSDT"];
  await mapLimit(symbols,3,async s=>{try{await binanceSpot(s);}catch(e){errors.push({provider:"Binance Spot",symbol:s,error:String((e as any)?.message||e).slice(0,220)});}});
  const derivativeHistoryDue=await rpc("mc_market_data_derivative_history_due",{});
  await mapLimit(["BTCUSDT","ETHUSDT","SOLUSDT"],3,async s=>{try{await binanceFutures(s,Boolean(derivativeHistoryDue));}catch(e){errors.push({provider:"Binance USD-M Futures",symbol:s,error:String((e as any)?.message||e).slice(0,220)});}});
  const cursors=await rpc("mc_market_data_claim_cursors",{p_limit:3});
  const backfillResults=[];
  for(const c of cursors||[]){try{backfillResults.push(await binanceCandlePage(c));}catch(e){const error=String((e as any)?.message||e).slice(0,220);errors.push({provider:c.provider,instrument:c.instrument_key,error});await rpc("mc_market_data_advance_cursor",{p_provider:c.provider,p_instrument_key:c.instrument_key,p_timeframe:c.timeframe,p_next_start_ms:c.next_start_ms,p_error:error});}}
  const yahooDue=await rpc("mc_market_data_yahoo_due",{});
  if(yahooDue)await mapLimit(["GC=F","SI=F","HG=F","^GSPC","^DJI","^IXIC"],3,async symbol=>{try{await yahooHistory(symbol);}catch(e){errors.push({provider:"Yahoo Finance Chart",symbol,error:String((e as any)?.message||e).slice(0,220)});}});
  try{await dexScreenerAndAuthorities();}catch(e){errors.push({provider:"DEX and token metadata",error:String((e as any)?.message||e).slice(0,220)});}
  let pumpdataLargeTradeStatus:any={pages:0,trades:0};
  try{pumpdataLargeTradeStatus=await pumpDataLargeTrades();}catch(e){const error=String((e as any)?.message||e).slice(0,220);errors.push({provider:"PumpData Large Trade Feed",error});pumpdataLargeTradeStatus={error};}
  let liquidationStream={window_ms:0,observations:0};
  try{liquidationStream=await captureLiquidations(5000);}catch(e){errors.push({provider:"Binance USD-M liquidation stream",error:String((e as any)?.message||e).slice(0,220)});}
  const status=errors.length===0?"success":(observations.length+candles.length+orderbooks.length+pools.length+authorities.length)>0?"partial":"error";
  const result=await rpc("mc_market_data_ingest",{
    p_observations:observations,p_candles:candles,p_orderbooks:orderbooks,p_pool_snapshots:pools,p_token_authorities:authorities,
    p_run:{provider:"multi-provider-real-market-data",started_at:started,status,error:errors.length?errors.slice(0,30):null,
      metadata:{sources:["Binance Spot Market Data","Binance USD-M Futures","Crypto.com Exchange","Yahoo Finance Chart","DexScreener","Jupiter Swap API v2","PumpData Large Trade Feed (minimum USD 1,000)","GeckoTerminal (separate pool OHLCV worker)","Solana Mainnet RPC"],
      delay_policy:"Binance REST exchange timestamps are preserved; quote/depth delay is unknown. Yahoo Finance and DexScreener are delayed_or_unknown. No real-time claim unless provider explicitly makes one.",
      synthetic_data:false,interpolation:false,crypto_com:cryptoComStatus,backfill:backfillResults,liquidation_stream:liquidationStream,pumpdata_large_trades:pumpdataLargeTradeStatus,jupiter_quotes:jupiterQuoteStatus,errors:errors.slice(0,50)}}
  });
  for(const cursor of backfillResults){
    await rpc("mc_market_data_advance_cursor",{p_provider:cursor.provider,p_instrument_key:cursor.instrument,p_timeframe:cursor.timeframe,p_next_start_ms:cursor.next_start_ms,p_error:null});
  }
    let tradesWritten=0;
  for(let i=0;i<trades.length;i+=500){
    const batchWritten=await rpc("mc_market_data_ingest_trades",{p_trades:trades.slice(i,i+500)});
    tradesWritten+=Number(batchWritten||0);
  }
  for(const cursor of tradeCursorUpdates){
    await rpc("mc_market_data_advance_trade_cursor",{p_instrument_key:cursor.instrument_key,p_next_from_id:cursor.next_from_id,p_bootstrapped:cursor.bootstrapped,p_error:null});
  }
  if(pumpdataLargeTradeStatus?.next_since!==undefined){
    await rpc("mc_pumpdata_update_cursor",{p_feed:"large_trades",p_next_since:pumpdataLargeTradeStatus.next_since,p_kept_since:pumpdataLargeTradeStatus.kept_since,p_error:pumpdataLargeTradeStatus.error||null});
  }
  return response({ok:true,status,counts:result,trades_written:tradesWritten,crypto_com:cryptoComStatus,backfill:backfillResults,errors:errors.slice(0,20),providers:["Binance Spot","Binance USD-M Futures","Crypto.com Exchange","Yahoo Finance Chart","DexScreener","PumpData Large Trade Feed","Solana Mainnet RPC"]});
 }catch(e){return response({ok:false,error:String((e as any)?.message||e).slice(0,800)},500);}
});
