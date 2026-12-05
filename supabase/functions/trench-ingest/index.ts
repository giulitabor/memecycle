const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ALLOWED_ORIGIN = "https://trench-intelligence-giuliataborelli-blips-projects.vercel.app";
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PROGRAMS = {pump:"6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",pumpSwap:"pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA"};
const cors = {"Access-Control-Allow-Origin":ALLOWED_ORIGIN,"Access-Control-Allow-Headers":"content-type, x-trench-ingest-secret","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});}
async function rpc(name,args){
 const headers={"Content-Type":"application/json","apikey":SERVICE_ROLE_KEY,"Content-Profile":"public","Accept-Profile":"public"};
 if(!SERVICE_ROLE_KEY.startsWith("sb_secret_"))headers.Authorization=`Bearer ${SERVICE_ROLE_KEY}`;
 const r=await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`,{method:"POST",headers,body:JSON.stringify(args)});
 const body=await r.text();if(!r.ok)throw new Error(`database_rpc_${r.status}: ${body.slice(0,600)}`);return body?JSON.parse(body):null;
}
function isoTime(ms){return Number.isFinite(Number(ms))&&Number(ms)>0?new Date(Number(ms)).toISOString():null;}
function sumFees(f){if(!f||typeof f!=="object")return null;let n=0n,ok=false;for(const k of ["fee","creatorFee","lpFee","protocolFee","coinCreatorFee","buybackFee"]){const v=f[k];if(v!=null&&/^\d+$/.test(String(v))){n+=BigInt(String(v));ok=true;}}return ok?n.toString():null;}

function mapTrade(t,source="trench-staging-server-proxy"){
 const swap=t.program==="pumpSwap"||t.program==="pumpswap",quote=t.quoteMint||null;
 const priceSol=t.priceSolPerToken??t.priceSol??(quote===WSOL?t.priceQuotePerToken:null);
 const normalized=(quote===WSOL||quote===USDC)&&t.amountSol!=null&&priceSol!=null&&Number(t.amountSol)>0&&Number(priceSol)>0;
 return {signature:String(t.signature||""),event_index:Number(String(t.id||"").split(":").pop())||0,program_id:swap?PROGRAMS.pumpSwap:PROGRAMS.pump,venue:swap?"pumpswap":"pump_fun",event_type:String(t.sourceEvent||t.instruction||"trade"),token_mint:String(t.mint||""),quote_mint:quote,side:["buy","sell"].includes(t.side)?t.side:"unknown",trader:t.wallet||null,pool:t.pool||null,token_amount_raw:t.tokenAmountRaw==null?null:String(t.tokenAmountRaw),quote_amount_raw:t.quoteAmountRaw==null?null:String(t.quoteAmountRaw),token_decimals:Number.isInteger(t.tokenDecimals)?t.tokenDecimals:null,quote_decimals:Number.isInteger(t.quoteDecimals)?t.quoteDecimals:null,amount_sol:normalized?String(t.amountSol):null,price_sol:normalized?String(priceSol):null,fee_amount_raw:sumFees(t.fees),virtual_token_reserves:t.reserves?.virtualToken==null?null:String(t.reserves.virtualToken),virtual_quote_reserves:t.reserves?.virtualSol==null?null:String(t.reserves.virtualSol),decode_confidence:t.decodeConfidence==="idl-event"?"high":(normalized?"medium":"low"),event_payload:{...t,ingestion_source:source,quote_normalized_to_sol:normalized},slot:Number(t.slot||0),block_time:isoTime(t.timestamp)};
}
function field(obj,paths){
 for(const path of paths){let v=obj;let ok=true;for(const k of path.split(".")){if(v==null||!Object.prototype.hasOwnProperty.call(v,k)){ok=false;break;}v=v[k];}if(ok)return {found:true,value:v};}
 return {found:false,value:null};
}
function nval(v){const n=Number(v);return Number.isFinite(n)?n:null;}
function topTenPct(report){
 const list=report?.topHolders??report?.top_holders??report?.holders??report?.token?.topHolders??report?.token?.holders;
 if(!Array.isArray(list)||!list.length)return null;
 const supply=nval(report?.token?.supply??report?.tokenMeta?.supply??report?.supply);
 const vals=list.slice(0,10).map(h=>{
  const p=nval(h?.pct??h?.percentage??h?.percent??h?.share);
  if(p!==null)return p;
  const amount=nval(h?.uiAmount??h?.amount??h?.balance);
  return amount!==null&&supply&&supply>0?(amount/supply)*100:null;
 });
 if(vals.some(v=>v===null))return null;
 const total=vals.reduce((a,b)=>a+b,0);
 return total<=1.5?total*100:total;
}
function buildRisk(mint,report,market,trades){
 const mintAuth=field(report,[ "token.mintAuthority","token.mint_authority","mintAuthority","mint_authority" ]);
 const freezeAuth=field(report,[ "token.freezeAuthority","token.freeze_authority","freezeAuthority","freeze_authority" ]);
 const score=nval(report?.score_normalised??report?.scoreNormalized??report?.score);
 const lp=nval(report?.lpLockedPct??report?.lp_locked_pct??report?.markets?.[0]?.lp?.lpLockedPct??report?.markets?.[0]?.lp?.lockedPct);
 const holders=topTenPct(report);
 const flags=Array.isArray(report?.risks)?report.risks:(Array.isArray(report?.risk)?report.risk:[]);
 const badFlags=flags.some(x=>["critical","danger","high"].includes(String(x?.level??x?.severity??x?.riskLevel??"").toLowerCase()));
 const curveRaw=Math.max(0,...trades.map(t=>nval(t?.reserves?.realSol??t?.realSol)??0));
 const curveSol=curveRaw>1000000?curveRaw/1e9:curveRaw;
 const liqUsd=nval(market?.liquidityUsd);
 const liqSol=liqUsd!==null&&liqUsd>=10000&&nval(market?.solUsd)?liqUsd/nval(market.solUsd):curveSol;
 const source=liqUsd!==null&&liqUsd>=10000?"dexscreener":curveSol>=10?"pump_curve":market?.liquiditySource??"unknown";
 const curvePass=source==="pump_curve"&&liqSol!==null&&liqSol>=10;
 const poolPass=source!=="pump_curve"&&liqUsd!==null&&liqUsd>=10000&&lp!==null&&lp>=80;
 const authPass=mintAuth.found&&freezeAuth.found&&mintAuth.value==null&&freezeAuth.value==null;
 const holderPass=holders!==null&&holders<=45;
 let status="watch";
 if(!report||score===null)status="unknown";
 else if(badFlags||score>50||(mintAuth.found&&mintAuth.value!=null)||(freezeAuth.found&&freezeAuth.value!=null))status="reject";
 else if(score<=25&&authPass&&holderPass&&(curvePass||poolPass))status="pass";
 const now=Date.now(),ttl=status==="pass"||status==="reject"?6*60*60*1000:60*60*1000;
 return {token_mint:mint,status,assessed_at:new Date(now).toISOString(),expires_at:new Date(now+ttl).toISOString(),
  rugcheck_score:score,lp_locked_pct:lp,liquidity_usd:liqUsd,liquidity_sol:liqSol,liquidity_source:source,
  dex_pair:market?.pairAddress??null,price_usd:nval(market?.priceUsd),price_sol:nval(market?.priceSol),
  mint_authority:mintAuth.found?mintAuth.value:null,freeze_authority:freezeAuth.found?freezeAuth.value:null,
  top10_holder_pct:holders,risk_flags:flags,sources:{rugcheck:"RugCheck cached report",market:"DexScreener batch"},
  evidence:{mint_authority_known:mintAuth.found,freeze_authority_known:freezeAuth.found,holder_data_available:holders!==null,
   curve_liquidity_sol:curveSol,liquidity_usd:liqUsd,lp_locked_pct:lp,curve_pass:curvePass,pool_pass:poolPass,
   safety_gate:"authority revoked + top10 <=45% + RugCheck <=25 + liquidity threshold"},
  last_error:null};
}
function unknownRisk(mint,error){
 const now=Date.now();return {token_mint:mint,status:"unknown",assessed_at:new Date(now).toISOString(),
  expires_at:new Date(now+60*60*1000).toISOString(),risk_flags:[],sources:{rugcheck:"RugCheck"},evidence:{fail_closed:true},last_error:String(error||"risk_report_unavailable").slice(0,500)};
}

Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({ok:false,error:"POST only"},405);
 if((req.headers.get("origin")||"")!==ALLOWED_ORIGIN)return json({ok:false,error:"origin_not_allowed"},403);
 if(!SUPABASE_URL||!SERVICE_ROLE_KEY)return json({ok:false,error:"edge_function_database_secrets_missing"},503);
 try{
  const secrets=await rpc("trench_worker_get_secrets",{});
  if(!secrets?.ingest_secret)return json({ok:false,error:"ingest_secret_not_configured"},503);
  if(req.headers.get("x-trench-ingest-secret")!==secrets.ingest_secret)return json({ok:false,error:"invalid_ingest_secret"},401);
  const scan=(await req.json())?.scan;
  if(!scan?.ok||!Array.isArray(scan.trades))return json({ok:false,error:"invalid_scan_payload"},400);
  if(scan.trades.length>24)return json({ok:false,error:"trade_batch_too_large"},413);
  const mapped=scan.trades.map(t=>mapTrade(t,scan.worker||"trench-headless-worker")).filter(t=>t.signature.length>=64&&t.signature.length<=100&&t.token_mint.length>=32&&t.token_mint.length<=50&&t.slot>0&&t.side!=="unknown");
  const byEvent=new Map();for(const t of mapped)byEvent.set(t.signature+":"+t.event_index,t);
  const trades=[...byEvent.values()];
  const programEvents=(Array.isArray(scan.programEvents)?scan.programEvents:[]).map((e:any)=>({
    signature:String(e.signature||""),program_id:String(e.program_id||""),event_index:Number(e.event_index||0),
    event_name:String(e.event_name||""),event_time:e.event_time||null,slot:Number(e.slot||0),
    idl_sha:String(e.idl_sha||""),event_source:String(e.event_source||"program_log"),
    event_payload:e.event_payload&&typeof e.event_payload==="object"?e.event_payload:{}
  })).filter((e:any)=>e.signature.length>=64&&e.signature.length<=100&&
    [PROGRAMS.pump,PROGRAMS.pumpSwap].includes(e.program_id)&&e.event_name&&e.slot>0&&e.idl_sha);
  if(programEvents.length>250)return json({ok:false,error:"program_event_batch_too_large"},413);
  const signatures=[...new Set([...trades.map(t=>t.signature),...programEvents.map((e:any)=>e.signature)])];
  const transactions=signatures.map(signature=>{
    const group=trades.filter(t=>t.signature===signature),eventGroup=programEvents.filter((e:any)=>e.signature===signature),first=group[0],event=eventGroup[0];
    return {signature,slot:first?.slot||event?.slot||0,block_time:first?.block_time||event?.event_time||null,
      transaction_version:"jsonParsed-event-decoded",
      program_ids:[...new Set([...group.map(t=>t.program_id),...eventGroup.map((e:any)=>e.program_id)])],
      raw_payload:{source:"trench-headless-worker",payload_kind:"official_idl_event_receipts",
        trades:group.map(t=>t.event_payload),program_events:eventGroup.map((e:any)=>({event_name:e.event_name,event_payload:e.event_payload,idl_sha:e.idl_sha}))}
    };
  });
  const cursors=[];
  if(Array.isArray(scan.cursors)){
   for(const c of scan.cursors){
    if(!c||![PROGRAMS.pump,PROGRAMS.pumpSwap].includes(c.program_id)||!c.last_signature||!Number.isFinite(Number(c.last_slot)))continue;
    cursors.push({program_id:c.program_id,last_signature:String(c.last_signature),last_slot:Number(c.last_slot),last_block_time:c.last_block_time||null,metadata:{source:"trench-headless-worker",...(c.metadata||{})}});
   }
  }else{
   for(const [program,sigs] of Object.entries(scan.processedSignatures||{})){if(!Array.isArray(sigs)||!sigs.length)continue;const pid=program==="pumpSwap"?PROGRAMS.pumpSwap:PROGRAMS.pump,relevant=trades.filter(t=>t.program_id===pid);cursors.push({program_id:pid,last_signature:sigs[0],last_slot:relevant.length?Math.max(...relevant.map(t=>t.slot)):null,last_block_time:relevant.map(t=>t.block_time).filter(Boolean).sort().at(-1)||null,metadata:{source:"trench-staging-server-proxy",signatures_in_scan:sigs.length}});}
  }
  const now=new Date().toISOString();
  const ingest=await rpc("trench_intelligence_ingest_batch",{p_transactions:transactions,p_trades:trades,p_cursors:cursors,p_run:{worker:scan.worker||"trench-staging-server-proxy",status:"succeeded",started_at:now,finished_at:now,signatures_seen:Number(scan.signaturesSeen||0),transactions_hydrated:Number(scan.hydratedTransactions||0),trades_decoded:trades.length,transfers_decoded:Number(scan.transfersDecoded||0),errors:scan.errors||[],metadata:{provider:scan.provider||"configured Solana RPC",normalization:scan.normalization||null,sol_normalized_trades:trades.filter(t=>t.amount_sol!=null).length,sol_usd:scan.solUsd??null,program_diagnostics:scan.programDiagnostics||[],note:"Decoded event receipts persisted; full raw RPC transaction bytes are not yet archived."}}});
  const eventIngest=programEvents.length?await rpc("trench_intelligence_ingest_program_events",{p_events:programEvents}):{upserted:0};
  const mints=[...new Set(trades.map(t=>t.token_mint))];
  let riskChecks=0,riskBudget="not_needed",riskError=null;
  if(mints.length){
   const due=await rpc("trench_pipeline_due_mints",{p_mints:mints,p_limit:2});
   const dueMints=Array.isArray(due)?due:[];
   if(dueMints.length){
    const claim=await rpc("trench_provider_claim",{p_provider:"rugcheck",p_max_calls:20,p_min_interval_seconds:300});
    if(claim?.allowed){
     const assessments=[];let providerStatus="success",providerMessage=null,retryAfter=null;
     for(const mint of dueMints){
      try{
       const response=await fetch(`https://api.rugcheck.xyz/v1/tokens/${encodeURIComponent(mint)}/report?cacheOnly=true`,{headers:{accept:"application/json"},signal:AbortSignal.timeout(8000)});
       if(response.status===429){
        providerStatus="rate_limited";providerMessage="RugCheck HTTP 429";retryAfter=Number(response.headers.get("retry-after"))||900;
        assessments.push(unknownRisk(mint,"rugcheck_rate_limited"));break;
       }
       if(!response.ok){assessments.push(unknownRisk(mint,`rugcheck_http_${response.status}`));continue;}
       const report=await response.json();
       assessments.push(buildRisk(mint,report,scan.marketData?.[mint]??{},scan.trades.filter(t=>t.mint===mint)));
       riskChecks++;
      }catch(e){providerStatus="error";providerMessage=String(e?.message||e);assessments.push(unknownRisk(mint,providerMessage));}
     }
     if(assessments.length)await rpc("trench_pipeline_upsert_risk",{p_assessments:assessments});
     await rpc("trench_provider_record",{p_provider:"rugcheck",p_status:providerStatus,p_error:providerMessage,p_retry_after_seconds:retryAfter});
     riskBudget="claimed";riskError=providerMessage;
    }else riskBudget=claim?.reason||"provider_budget_blocked";
   }else riskBudget="no_due_mints";
  }
  if(mints.length)await rpc("trench_pipeline_analyze",{p_mints:mints});
  const graduation=mints.length?await rpc("trench_pipeline_update_graduations",{p_mints:mints}):{mints_updated:0};
  const paperEntries={entered:[],skipped:[{reason:"execution_disabled_research_only",detail:"No paper or live orders are created by the research ingestion pipeline."}]};
  const paper=await rpc("trench_paper_state",{});
  const pipeline=await rpc("trench_pipeline_state",{});
  const historicalOutcomes=await rpc("trench_refresh_historical_outcomes",{p_limit:50000});
  return json({ok:true,ingestion:ingest,program_events:eventIngest,paper,paperEntries,graduation,pipeline,historical_outcomes:historicalOutcomes,accepted_trades:trades.length,authoritative_events:programEvents.length,sol_normalized_trades:trades.filter(t=>t.amount_sol!=null).length,risk_checks:riskChecks,risk_budget:riskBudget,risk_error:riskError});
 }catch(e){return json({ok:false,error:String(e?.message||e).slice(0,900)},500);}
});