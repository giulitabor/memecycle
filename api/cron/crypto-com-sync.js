import {createHash} from "node:crypto";
export const config={maxDuration:60};
const ROOT="https://api.crypto.com/exchange/v1/public";
const num=v=>v===null||v===undefined||v===""||!Number.isFinite(Number(v))?null:Number(v);
const iso=v=>Number.isFinite(Number(v))&&Number(v)>0?new Date(Number(v)).toISOString():null;
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
async function provider(path){const r=await fetch(ROOT+"/"+path,{headers:{accept:"application/json"},signal:AbortSignal.timeout(12000)});const b=await r.json();if(!r.ok||String(b?.code)!=="0")throw new Error("Crypto.com "+path+" HTTP "+r.status+" code "+String(b?.code||"unknown"));return b?.result?.data??[];}
export default async function handler(req,res){
 if(req.method!=="GET"&&req.method!=="POST"){res.setHeader("Allow","GET, POST");return res.status(405).json({error:"Method not allowed"});}
 const secret=process.env.CRON_SECRET,supabase=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!secret||!supabase||!key)return res.status(503).json({error:"Crypto.com ingestion is not configured; server-side Supabase credentials are required."});
 if(req.headers.authorization!=="Bearer "+secret)return res.status(401).json({error:"Unauthorized"});
 let origin;try{origin=new URL(supabase);}catch{return res.status(500).json({error:"Invalid Supabase URL"});}
 if(origin.protocol!=="https:"||!origin.hostname.endsWith(".supabase.co"))return res.status(500).json({error:"Supabase host safety check failed"});
 const headers={authorization:"Bearer "+key,apikey:key,"content-type":"application/json","Content-Profile":"public","Accept-Profile":"public"};
 const rpc=async(name,body)=>{const r=await fetch(origin.origin+"/rest/v1/rpc/"+name,{method:"POST",headers,body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error(name+" HTTP "+r.status+" "+(await r.text()).slice(0,200));return r.json();};
 const started=new Date().toISOString();
 try{
  const [all,tickers]=await Promise.all([provider("get-instruments"),provider("get-tickers")]);
  const eligible=all.filter(x=>{const k=String(x.inst_type||"").toUpperCase(),digital=!x.product_type||String(x.product_type).toUpperCase()==="DIGITAL_CURRENCIES";return digital&&(["CCY_PAIR","SPOT","PERPETUAL_SWAP","FUTURE","FUTURES"].includes(k)||/PERP|FUTURE/.test(String(x.symbol||"")));});
  const tm=new Map(tickers.map(x=>[x.i,x]));
  const registry=eligible.map(x=>{const k=String(x.inst_type||"").toUpperCase(),deriv=k!=="CCY_PAIR"&&k!=="SPOT",contract=deriv?(k.includes("PERPETUAL")?"perpetual":"future"):"spot",base=String(x.base_ccy||"").toUpperCase(),quote=String(x.quote_ccy||"").toUpperCase(),symbol=String(x.symbol||"");return {instrument_key:"cryptocom:"+contract+":"+symbol,asset_class:deriv?"crypto_derivative":"crypto",base_asset:base||null,quote_asset:quote||null,canonical_name:x.display_name||[base,quote].filter(Boolean).join(" / "),exchange_symbol:symbol,contract_type:contract,metadata:{provider:"Crypto.com Exchange",inst_type:x.inst_type,product_type:x.product_type||null,tradable:x.tradable===true,price_tick_size:x.price_tick_size||null,qty_tick_size:x.qty_tick_size||null,quantity_decimals:x.quantity_decimals??null,quote_decimals:x.quote_decimals??null,max_leverage:x.max_leverage||null,expiry_timestamp_ms:x.expiry_timestamp_ms||null,underlying_symbol:x.underlying_symbol||null,raw_instrument:x}};});
  const observations=[];for(const i of registry){const t=tm.get(i.exchange_symbol);if(!t)continue;const event=iso(t.t),raw={...t,contract_type:i.contract_type,retrieved_at:new Date().toISOString()};observations.push({provider:"Crypto.com Exchange",provider_endpoint:"public/get-tickers",source_url:ROOT+"/get-tickers",instrument_key:i.instrument_key,market_type:i.contract_type,observation_type:"ticker",event_at:event,provider_event_at:event,delay_status:"exchange_timestamped",observed_lag_ms:event?Math.max(0,Date.now()-Date.parse(event)):null,bid:num(t.b),ask:num(t.k),last_price:num(t.a),price:num(t.a),volume_24h:num(t.v),liquidity_usd:null,raw,payload_sha256:hash(raw)});}
  const upserted=await rpc("mc_crypto_com_upsert_instruments",{p_instruments:registry});
  const ingest=await rpc("mc_market_data_ingest",{p_observations:observations,p_candles:[],p_orderbooks:[],p_pool_snapshots:[],p_token_authorities:[],p_run:{provider:"Crypto.com Exchange",started_at:started,status:"success",metadata:{instruments_seen:registry.length,tickers_seen:tickers.length,observations_attempted:observations.length,spot_instruments:registry.filter(x=>x.contract_type==="spot").length,perpetual_instruments:registry.filter(x=>x.contract_type==="perpetual").length,other_derivatives:registry.filter(x=>x.contract_type==="future").length,synthetic_data:false}}});
  return res.status(200).json({status:"success",provider:"Crypto.com Exchange",started_at:started,finished_at:new Date().toISOString(),instruments_upserted:upserted,provider_instruments:all.length,eligible_instruments:registry.length,tickers_received:tickers.length,observations_attempted:observations.length,ingest,synthetic_data:false,execution_enabled:false});
 }catch(e){return res.status(502).json({status:"error",provider:"Crypto.com Exchange",error:String(e?.message||e).slice(0,300),synthetic_data:false,execution_enabled:false});}
}
