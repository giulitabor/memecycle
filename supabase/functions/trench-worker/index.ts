const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RPC_URL = Deno.env.get("SOLANA_RPC_URL") || "https://api.mainnet-beta.solana.com";
const PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PUMPSWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const WSOL = "So11111111111111111111111111111111111111112";
const INGEST_URL = SUPABASE_URL + "/functions/v1/trench-ingest";
let rpcCalls = 0;

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}
async function db(name: string, args: Record<string, unknown> = {}) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json", "apikey": SERVICE_ROLE_KEY,
    "Content-Profile": "public", "Accept-Profile": "public"
  };
  if (!SERVICE_ROLE_KEY.startsWith("sb_secret_")) headers.Authorization = `Bearer ${SERVICE_ROLE_KEY}`;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST", headers, body: JSON.stringify(args), signal: AbortSignal.timeout(15000)
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`db_${name}_${r.status}: ${body.slice(0,500)}`);
  return body ? JSON.parse(body) : null;
}
async function solana(method: string, params: unknown[]) {
  rpcCalls++;
  const r = await fetch(RPC_URL, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcCalls, method, params }),
    signal: AbortSignal.timeout(12000)
  });
  const j = await r.json();
  if (r.status === 429 || j.error?.code === 429) {
    const e = new Error("SOLANA_RPC_RATE_LIMITED"); (e as any).rateLimited = true; throw e;
  }
  if (!r.ok || j.error) throw new Error(j.error?.message || `solana_rpc_http_${r.status}`);
  return j.result;
}
function accountKeys(tx: any): string[] {
  return (tx?.transaction?.message?.accountKeys || []).map((x: any) => typeof x === "string" ? x : x?.pubkey).filter(Boolean);
}
function txPrograms(tx: any, keys: string[]): Set<string> {
  const out = new Set<string>();
  for (const ix of tx?.transaction?.message?.instructions || []) {
    const id = ix.programId || keys[ix.programIdIndex]; if (id) out.add(id);
  }
  for (const group of tx?.meta?.innerInstructions || []) for (const ix of group.instructions || []) {
    const id = ix.programId || keys[ix.programIdIndex]; if (id) out.add(id);
  }
  for (const key of keys) if (key === PUMP || key === PUMPSWAP) out.add(key);
  return out;
}
function tokenRows(tx: any, keys: string[]) {
  const map = new Map<string, { owner: string; mint: string; decimals: number; amount: bigint; account: string }>();
  for (const [field, sign] of [["preTokenBalances", -1], ["postTokenBalances", 1]] as any) {
    for (const b of tx?.meta?.[field] || []) {
      const owner = b.owner || "";
      const mint = b.mint || "";
      if (!owner || !mint) continue;
      const account = keys[Number(b.accountIndex)] || "";
      const key = owner + "|" + mint;
      const prev = map.get(key) || { owner, mint, decimals: Number(b.uiTokenAmount?.decimals ?? 0), amount: 0n, account };
      prev.amount += BigInt(String(b.uiTokenAmount?.amount || "0")) * BigInt(sign);
      prev.decimals = Number(b.uiTokenAmount?.decimals ?? prev.decimals);
      map.set(key, prev);
    }
  }
  return [...map.values()].filter(x => x.amount !== 0n);
}

const OFFICIAL_EVENT_IDL = {"pumpProgram":"6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P","pumpIdlSha":"bb79d04e5a4ef8b286d67511757c23a15672ef51","pumpSource":"https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump.json","pumpEvents":[{"name":"TradeEvent","discriminator":[189,219,127,211,78,230,97,238],"fields":[{"name":"mint","type":"pubkey"},{"name":"sol_amount","type":"u64"},{"name":"token_amount","type":"u64"},{"name":"is_buy","type":"bool"},{"name":"user","type":"pubkey"},{"name":"timestamp","type":"i64"},{"name":"virtual_sol_reserves","type":"u64"},{"name":"virtual_token_reserves","type":"u64"},{"name":"real_sol_reserves","type":"u64"},{"name":"real_token_reserves","type":"u64"},{"name":"fee_recipient","type":"pubkey"},{"name":"fee_basis_points","type":"u64"},{"name":"fee","type":"u64"},{"name":"creator","type":"pubkey"},{"name":"creator_fee_basis_points","type":"u64"},{"name":"creator_fee","type":"u64"},{"name":"track_volume","type":"bool"},{"name":"total_unclaimed_tokens","type":"u64"},{"name":"total_claimed_tokens","type":"u64"},{"name":"current_sol_volume","type":"u64"},{"name":"last_update_timestamp","type":"i64"},{"name":"ix_name","type":"string"},{"name":"mayhem_mode","type":"bool"},{"name":"cashback_fee_basis_points","type":"u64"},{"name":"cashback","type":"u64"},{"name":"buyback_fee_basis_points","type":"u64"},{"name":"buyback_fee","type":"u64"},{"name":"shareholders","type":{"vec":{"defined":{"name":"Shareholder"}}}},{"name":"quote_mint","type":"pubkey"},{"name":"quote_amount","type":"u64"},{"name":"virtual_quote_reserves","type":"u64"},{"name":"real_quote_reserves","type":"u64"},{"name":"holder_rewards_bps","type":"u64"},{"name":"holder_rewards","type":"u64"},{"name":"creator_fee_unclaimed","type":"u64"}]},{"name":"CompleteEvent","discriminator":[95,114,97,156,212,46,152,8],"fields":[{"name":"user","type":"pubkey"},{"name":"mint","type":"pubkey"},{"name":"bonding_curve","type":"pubkey"},{"name":"timestamp","type":"i64"},{"name":"quote_mint","type":"pubkey"}]},{"name":"CompletePumpAmmMigrationEvent","discriminator":[189,233,93,185,92,148,234,148],"fields":[{"name":"user","type":"pubkey"},{"name":"mint","type":"pubkey"},{"name":"mint_amount","type":"u64"},{"name":"sol_amount","docs":["The variable is interpreted as `amount` in the offchain services","It is amount in terms of quoteMint for the bondingCurve","The rename is not done yet to avoid breaking changes in offchain services."],"type":"u64"},{"name":"pool_migration_fee","type":"u64"},{"name":"bonding_curve","type":"pubkey"},{"name":"timestamp","type":"i64"},{"name":"pool","type":"pubkey"},{"name":"quote_mint","type":"pubkey"}]}],"pumpTypes":[{"name":"Shareholder","type":{"kind":"struct","fields":[{"name":"address","type":"pubkey"},{"name":"share_bps","type":"u16"}]}}],"ammProgram":"pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA","ammIdlSha":"d907b16a91f035aeb3c3182bfa0972a91bf23a86","ammSource":"https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump_amm.json","ammEvents":[{"name":"BuyEvent","discriminator":[103,244,82,31,44,245,119,119],"fields":[{"name":"timestamp","type":"i64"},{"name":"base_amount_out","type":"u64"},{"name":"max_quote_amount_in","type":"u64"},{"name":"user_base_token_reserves","type":"u64"},{"name":"user_quote_token_reserves","type":"u64"},{"name":"pool_base_token_reserves","type":"u64"},{"name":"pool_quote_token_reserves","type":"u64"},{"name":"quote_amount_in","type":"u64"},{"name":"lp_fee_basis_points","type":"u64"},{"name":"lp_fee","type":"u64"},{"name":"protocol_fee_basis_points","type":"u64"},{"name":"protocol_fee","type":"u64"},{"name":"quote_amount_in_with_lp_fee","type":"u64"},{"name":"user_quote_amount_in","type":"u64"},{"name":"pool","type":"pubkey"},{"name":"user","type":"pubkey"},{"name":"user_base_token_account","type":"pubkey"},{"name":"user_quote_token_account","type":"pubkey"},{"name":"protocol_fee_recipient","type":"pubkey"},{"name":"protocol_fee_recipient_token_account","type":"pubkey"},{"name":"coin_creator","type":"pubkey"},{"name":"coin_creator_fee_basis_points","type":"u64"},{"name":"coin_creator_fee","type":"u64"},{"name":"track_volume","type":"bool"},{"name":"total_unclaimed_tokens","type":"u64"},{"name":"total_claimed_tokens","type":"u64"},{"name":"current_sol_volume","type":"u64"},{"name":"last_update_timestamp","type":"i64"},{"name":"min_base_amount_out","type":"u64"},{"name":"ix_name","type":"string"},{"name":"cashback_fee_basis_points","type":"u64"},{"name":"cashback","type":"u64"},{"name":"buyback_fee_basis_points","type":"u64"},{"name":"buyback_fee","type":"u64"},{"name":"virtual_quote_reserves","type":"i128"},{"name":"can_boost","type":"bool"},{"name":"base_supply","type":"u64"},{"name":"holder_rewards_bps","type":"u64"},{"name":"holder_rewards","type":"u64"},{"name":"creator_fee_unclaimed","type":"u64"}]},{"name":"SellEvent","discriminator":[62,47,55,10,165,3,220,42],"fields":[{"name":"timestamp","type":"i64"},{"name":"base_amount_in","type":"u64"},{"name":"min_quote_amount_out","type":"u64"},{"name":"user_base_token_reserves","type":"u64"},{"name":"user_quote_token_reserves","type":"u64"},{"name":"pool_base_token_reserves","type":"u64"},{"name":"pool_quote_token_reserves","type":"u64"},{"name":"quote_amount_out","type":"u64"},{"name":"lp_fee_basis_points","type":"u64"},{"name":"lp_fee","type":"u64"},{"name":"protocol_fee_basis_points","type":"u64"},{"name":"protocol_fee","type":"u64"},{"name":"quote_amount_out_without_lp_fee","type":"u64"},{"name":"user_quote_amount_out","type":"u64"},{"name":"pool","type":"pubkey"},{"name":"user","type":"pubkey"},{"name":"user_base_token_account","type":"pubkey"},{"name":"user_quote_token_account","type":"pubkey"},{"name":"protocol_fee_recipient","type":"pubkey"},{"name":"protocol_fee_recipient_token_account","type":"pubkey"},{"name":"coin_creator","type":"pubkey"},{"name":"coin_creator_fee_basis_points","type":"u64"},{"name":"coin_creator_fee","type":"u64"},{"name":"cashback_fee_basis_points","type":"u64"},{"name":"cashback","type":"u64"},{"name":"buyback_fee_basis_points","type":"u64"},{"name":"buyback_fee","type":"u64"},{"name":"virtual_quote_reserves","type":"i128"},{"name":"can_boost","type":"bool"},{"name":"base_supply","type":"u64"},{"name":"holder_rewards_bps","type":"u64"},{"name":"holder_rewards","type":"u64"},{"name":"creator_fee_unclaimed","type":"u64"}]},{"name":"CreatePoolEvent","discriminator":[177,49,12,210,160,118,167,116],"fields":[{"name":"timestamp","type":"i64"},{"name":"index","type":"u16"},{"name":"creator","type":"pubkey"},{"name":"base_mint","type":"pubkey"},{"name":"quote_mint","type":"pubkey"},{"name":"base_mint_decimals","type":"u8"},{"name":"quote_mint_decimals","type":"u8"},{"name":"base_amount_in","type":"u64"},{"name":"quote_amount_in","type":"u64"},{"name":"pool_base_amount","type":"u64"},{"name":"pool_quote_amount","type":"u64"},{"name":"minimum_liquidity","type":"u64"},{"name":"initial_liquidity","type":"u64"},{"name":"lp_token_amount_out","type":"u64"},{"name":"pool_bump","type":"u8"},{"name":"pool","type":"pubkey"},{"name":"lp_mint","type":"pubkey"},{"name":"user_base_token_account","type":"pubkey"},{"name":"user_quote_token_account","type":"pubkey"},{"name":"coin_creator","type":"pubkey"},{"name":"is_mayhem_mode","type":"bool"},{"name":"creator_fee_bps","type":"u64"},{"name":"can_edit_creator_fee","type":"bool"},{"name":"is_holder_reward","type":"bool"}]}],"ammTypes":[]};
const IDL_PROGRAMS = new Map([
 [OFFICIAL_EVENT_IDL.pumpProgram,{idlSha:OFFICIAL_EVENT_IDL.pumpIdlSha,source:OFFICIAL_EVENT_IDL.pumpSource,events:OFFICIAL_EVENT_IDL.pumpEvents,types:OFFICIAL_EVENT_IDL.pumpTypes}],
 [OFFICIAL_EVENT_IDL.ammProgram,{idlSha:OFFICIAL_EVENT_IDL.ammIdlSha,source:OFFICIAL_EVENT_IDL.ammSource,events:OFFICIAL_EVENT_IDL.ammEvents,types:OFFICIAL_EVENT_IDL.ammTypes}]
]);
function b58encode(bytes:Uint8Array):string{const a="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";let z=0;while(z<bytes.length&&bytes[z]===0)z++;const d:number[]=[];for(let i=z;i<bytes.length;i++){let c=bytes[i];for(let j=0;j<d.length;j++){c+=d[j]*256;d[j]=c%58;c=Math.floor(c/58);}while(c){d.push(c%58);c=Math.floor(c/58);}}return "1".repeat(z)+d.reverse().map(x=>a[x]).join("");}
function b58decode(v:string):Uint8Array{const a="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";const d:number[]=[];let z=0;while(z<v.length&&v[z]==="1")z++;for(let i=z;i<v.length;i++){let c=a.indexOf(v[i]);if(c<0)throw Error("bad_base58");for(let j=0;j<d.length;j++){c+=d[j]*58;d[j]=c&255;c>>=8;}while(c){d.push(c&255);c>>=8;}}return new Uint8Array([...Array(z).fill(0),...d.reverse()]);}
class BorshReader{data:Uint8Array;offset=0;constructor(data:Uint8Array){this.data=data;}take(n:number){if(n<0||this.offset+n>this.data.length)throw Error("borsh_eof");const x=this.data.slice(this.offset,this.offset+n);this.offset+=n;return x;}integer(n:number,s=false):string|number{const b=this.take(n);let v=0n;for(let i=n-1;i>=0;i--)v=(v<<8n)|BigInt(b[i]);if(s)v=BigInt.asIntN(n*8,v);return n<=4?Number(v):v.toString();}u32(){return Number(this.integer(4));}}
function readBorsh(r:BorshReader,t:any,types:any[]):any{
 if(typeof t==="string"){if(t==="pubkey")return b58encode(r.take(32));if(t==="bool")return r.take(1)[0]!==0;if(t==="u8")return Number(r.integer(1));if(t==="i8")return Number(r.integer(1,true));if(t==="u16")return Number(r.integer(2));if(t==="i16")return Number(r.integer(2,true));if(t==="u32")return Number(r.integer(4));if(t==="i32")return Number(r.integer(4,true));if(t==="u64")return r.integer(8);if(t==="i64")return r.integer(8,true);if(t==="u128")return r.integer(16);if(t==="i128")return r.integer(16,true);if(t==="string"){const n=r.u32();if(n>4096)throw Error("string_too_large");return new TextDecoder().decode(r.take(n));}throw Error("unsupported_type_"+t);}
 if(t?.vec){const n=r.u32();if(n>1000)throw Error("vec_too_large");return Array.from({length:n},()=>readBorsh(r,t.vec,types));}
 if(t?.option)return r.take(1)[0]===0?null:readBorsh(r,t.option,types);
 if(t?.array){const x=Array.isArray(t.array)?t.array[0]:t.array.type,n=Array.isArray(t.array)?t.array[1]:t.array.len;return Array.from({length:n},()=>readBorsh(r,x,types));}
 if(t?.defined){const name=typeof t.defined==="string"?t.defined:t.defined.name,def=types.find(x=>x.name===name);if(!def)throw Error("unknown_type_"+name);if(def.type?.kind==="struct"){const o:any={};for(const f of def.type.fields||[])o[f.name]=readBorsh(r,f.type,types);return o;}}
 throw Error("unsupported_schema");
}
function parseIdlEvent(pid:string,bytes:Uint8Array,source:string){if(bytes.length<8)return null;const s=IDL_PROGRAMS.get(pid);if(!s)return null;const e=s.events.find((x:any)=>x.discriminator.every((v:number,i:number)=>bytes[i]===v));if(!e)return null;const r=new BorshReader(bytes.slice(8)),fields:any={};let complete=true;for(const f of e.fields){try{fields[f.name]=readBorsh(r,f.type,s.types);}catch{complete=false;break;}}const req=e.name==="TradeEvent"?["mint","user","sol_amount","token_amount","is_buy"]:e.name==="BuyEvent"?["base_amount_out","pool","user","user_base_token_account","user_quote_token_account"]:e.name==="SellEvent"?["base_amount_in","pool","user","user_base_token_account","user_quote_token_account"]:e.name==="CreatePoolEvent"?["base_mint","quote_mint","pool","creator"]:e.name==="CompletePumpAmmMigrationEvent"?["mint","pool","quote_mint"]:e.name==="CompleteEvent"?["mint","quote_mint"]:[];if(req.some(k=>fields[k]===undefined))return null;return {programId:pid,eventName:e.name,fields,idlSha:s.idlSha,idlSource:s.source,eventSource:source,complete,discriminator:e.discriminator};}
function decodeProgramEvents(signature:string,tx:any){const out:any[]=[],seen=new Set<string>(),keys=accountKeys(tx);const add=(pid:string,b:Uint8Array,source:string)=>{const e=parseIdlEvent(pid,b,source);if(!e)return;const key=pid+":"+e.eventName+":"+Array.from(b).join(",");if(seen.has(key))return;seen.add(key);const ts=Number(e.fields.timestamp||tx.blockTime||0);out.push({...e,signature,eventIndex:out.length,slot:Number(tx.slot||0),eventTime:ts>0?new Date(ts*1000).toISOString():null});};const stack:string[]=[];for(const line of tx?.meta?.logMessages||[]){const inv=line.match(/^Program ([1-9A-HJ-NP-Za-km-z]+) invoke \[/);if(inv){stack.push(inv[1]);continue;}if(line.startsWith("Program data: ")){const pid=stack[stack.length-1];if(IDL_PROGRAMS.has(pid)){try{add(pid,new Uint8Array(Array.from(atob(line.slice(14).trim()),c=>c.charCodeAt(0))),"program_log");}catch{}}continue;}const ex=line.match(/^Program ([1-9A-HJ-NP-Za-km-z]+) (?:success|failed:)/);if(ex){for(let j=stack.length-1;j>=0;j--)if(stack[j]===ex[1]){stack.splice(j);break;}}}
 for(const group of [{instructions:tx?.transaction?.message?.instructions||[]},...(tx?.meta?.innerInstructions||[])])for(const ix of group.instructions||[]){const pid=ix.programId||keys[ix.programIdIndex];if(!IDL_PROGRAMS.has(pid)||!ix.data)continue;try{add(pid,b58decode(ix.data),"event_cpi_instruction");}catch{}}
 return out;}
function tokenAccountMetadata(tx:any){
 const keys=accountKeys(tx),m=new Map<string,any>();
 for(const f of ["preTokenBalances","postTokenBalances"])for(const b of tx?.meta?.[f]||[]){const a=keys[Number(b.accountIndex)];if(a)m.set(a,{owner:b.owner||null,mint:b.mint||null,decimals:Number(b.uiTokenAmount?.decimals??0)});}
 const groups=[{instructions:tx?.transaction?.message?.instructions||[]},...(tx?.meta?.innerInstructions||[])];
 for(const g of groups)for(const ix of g.instructions||[]){const info=ix?.parsed?.info||{};if(!info.source||!info.destination||!info.mint)continue;const dec=Number(info.tokenAmount?.decimals??info.decimals??m.get(info.source)?.decimals??m.get(info.destination)?.decimals??0);for(const a of [info.source,info.destination]){const prior=m.get(a)||{};m.set(a,{owner:prior.owner||info.authority||null,mint:prior.mint||info.mint,decimals:prior.decimals??dec});}}
 return m;
}
function eventToTrade(signature:string,tx:any,e:any){const f=e.fields,meta=tokenAccountMetadata(tx);let mint="",quoteMint="",wallet="",pool:string|null=null,side:"buy"|"sell",tokenRaw="",quoteRaw="",td=0,qd=9,fees="0",vrT:any=null,vrQ:any=null;
 if(e.eventName==="TradeEvent"){mint=String(f.mint);const rawQuoteMint=String(f.quote_mint||WSOL);quoteMint=rawQuoteMint==="11111111111111111111111111111111"?WSOL:rawQuoteMint;wallet=String(f.user);side=f.is_buy?"buy":"sell";tokenRaw=String(f.token_amount);quoteRaw=String(f.quote_amount||f.sol_amount||"0");const tm=[...meta.values()].find((x:any)=>x.owner===wallet&&x.mint===mint),qm=[...meta.values()].find((x:any)=>x.owner===wallet&&x.mint===quoteMint);td=tm?.decimals??6;qd=qm?.decimals??(quoteMint===WSOL?9:6);fees=(BigInt(String(f.fee||"0"))+BigInt(String(f.creator_fee||"0"))+BigInt(String(f.cashback||"0"))+BigInt(String(f.buyback_fee||"0"))).toString();vrT=f.virtual_token_reserves??null;vrQ=f.virtual_quote_reserves??f.virtual_sol_reserves??null;}
 else if(e.eventName==="BuyEvent"||e.eventName==="SellEvent"){
  const buy=e.eventName==="BuyEvent";wallet=String(f.user);pool=String(f.pool);
  const bm=meta.get(String(f.user_base_token_account)),qm=meta.get(String(f.user_quote_token_account));
  const baseMint=String(bm?.mint||""),eventQuoteMint=String(qm?.mint||"");
  if(!baseMint||!eventQuoteMint)return null;
  const baseRaw=String(buy?f.base_amount_out:f.base_amount_in);
  const eventQuoteRaw=String(buy?(f.user_quote_amount_in||f.quote_amount_in):(f.user_quote_amount_out||f.quote_amount_out));
  const quoteIsBase=baseMint===WSOL||baseMint==="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  if(quoteIsBase){mint=eventQuoteMint;quoteMint=baseMint;side=buy?"sell":"buy";tokenRaw=eventQuoteRaw;quoteRaw=baseRaw;td=Number(qm?.decimals??6);qd=Number(bm?.decimals??(baseMint===WSOL?9:6));}
  else{mint=baseMint;quoteMint=eventQuoteMint;side=buy?"buy":"sell";tokenRaw=baseRaw;quoteRaw=eventQuoteRaw;td=Number(bm?.decimals??6);qd=Number(qm?.decimals??(quoteMint===WSOL?9:6));}
  fees=(BigInt(String(f.lp_fee||"0"))+BigInt(String(f.protocol_fee||"0"))+BigInt(String(f.coin_creator_fee||"0"))+BigInt(String(f.cashback||"0"))+BigInt(String(f.buyback_fee||"0"))).toString();
  vrT=f.pool_base_token_reserves??null;vrQ=f.virtual_quote_reserves??f.pool_quote_token_reserves??null;
 }else return null;
 if(!mint||!wallet||!tokenRaw||!quoteRaw||BigInt(tokenRaw)<=0n||BigInt(quoteRaw)<=0n)return null;const amountSol=quoteMint===WSOL?Number(quoteRaw)/1e9:null,tokenUi=Number(tokenRaw)/Math.pow(10,td),price=amountSol!==null&&tokenUi>0?amountSol/tokenUi:null;
 return {id:signature+":"+e.eventIndex,signature,program:e.programId===OFFICIAL_EVENT_IDL.ammProgram?"pumpSwap":"pump",mint,quoteMint,side,wallet,pool,tokenAmountRaw:tokenRaw,quoteAmountRaw:quoteRaw,tokenDecimals:td,quoteDecimals:qd,amountSol,priceSolPerToken:price,fees:e.eventName==="TradeEvent"?{fee:f.fee||"0",creatorFee:f.creator_fee||"0",cashback:f.cashback||"0",buybackFee:f.buyback_fee||"0"}:{lpFee:f.lp_fee||"0",protocolFee:f.protocol_fee||"0",creatorFee:f.coin_creator_fee||"0",cashback:f.cashback||"0",buybackFee:f.buyback_fee||"0"},reserves:{virtualToken:vrT,virtualSol:vrQ},slot:Number(tx.slot||0),timestamp:e.eventTime?new Date(e.eventTime).getTime():Number(tx.blockTime||0)*1000,sourceEvent:e.eventName,decodeConfidence:"idl-event",eventPayload:{eventName:e.eventName,programId:e.programId,fields:f,idlSha:e.idlSha,idlSource:e.idlSource,eventSource:e.eventSource,complete:e.complete}};}

function balanceTrades(signature: string, tx: any, program: string) {
  const keys = accountKeys(tx), meta = tx?.meta;
  if (!meta || meta.err || !keys.length) return [];
  const programs = txPrograms(tx, keys);
  if (!programs.has(program)) return [];
  const tokens = tokenRows(tx, keys);
  const result: any[] = [];
  let eventIndex = 0;
  for (const t of tokens) {
    const accountIndex = keys.indexOf(t.owner);
    if (accountIndex < 0) continue;
    const pre = Number(meta.preBalances?.[accountIndex] ?? 0);
    const post = Number(meta.postBalances?.[accountIndex] ?? 0);
    const fee = accountIndex === 0 ? Number(meta.fee || 0) : 0;
    const netLamports = post - pre + fee;
    const side = t.amount > 0n ? "buy" : "sell";
    const amountSol = side === "buy" ? -netLamports / 1e9 : netLamports / 1e9;
    if (!Number.isFinite(amountSol) || amountSol <= 0.000001) continue;
    const tokenRaw = t.amount < 0n ? -t.amount : t.amount;
    const tokenUi = Number(tokenRaw) / Math.pow(10, t.decimals);
    if (!Number.isFinite(tokenUi) || tokenUi <= 0) continue;
    const price = amountSol / tokenUi;
    result.push({
      id: `${signature}:${eventIndex}`, signature, program: program === PUMPSWAP ? "pumpSwap" : "pump",
      mint: t.mint, quoteMint: WSOL, side, wallet: t.owner,
      tokenAmountRaw: tokenRaw.toString(), quoteAmountRaw: String(Math.round(amountSol * 1e9)),
      tokenDecimals: t.decimals, quoteDecimals: 9, amountSol, priceSolPerToken: price,
      slot: Number(tx.slot || 0), timestamp: Number(tx.blockTime || 0) * 1000,
      sourceEvent: "token-balance-delta-inferred", decodeConfidence: "balance-delta-inferred"
    });
    eventIndex++;
  }
  return result;
}
function transfersFromTx(signature: string, tx: any) {
  const keys = accountKeys(tx);
  const tokenMetaByAccount = new Map<string, { owner: string; mint: string; decimals: number }>();
  for (const field of ["preTokenBalances", "postTokenBalances"]) for (const b of tx?.meta?.[field] || []) {
    const account = keys[Number(b.accountIndex)];
    if (account && b.owner) tokenMetaByAccount.set(account, { owner: b.owner, mint: b.mint || "", decimals: Number(b.uiTokenAmount?.decimals ?? 0) });
  }
  const out: any[] = [];
  const addIx = (ix: any, index: number) => {
    const parsed = ix?.parsed, info = parsed?.info || {};
    if (!parsed || !info) return;
    if (ix.program === "system" && parsed.type === "transfer") {
      const source = info.source, destination = info.destination, amount = info.lamports;
      if (source && destination && amount && source !== destination) out.push({
        signature, instruction_index: index, transfer_type: "sol",
        source_owner: source, destination_owner: destination,
        source_account: source, destination_account: destination, mint: null,
        amount_raw: String(amount), decimals: 9, slot: Number(tx.slot || 0),
        block_time: tx.blockTime ? new Date(Number(tx.blockTime) * 1000).toISOString() : null,
        evidence: { source: "parsed_system_transfer", confidence: "parsed" }
      });
      return;
    }
    if ((ix.program === "spl-token" || ix.program === "spl-token-2022") &&
        (parsed.type === "transfer" || parsed.type === "transferChecked")) {
      const source = info.source, destination = info.destination;
      const sourceMeta = tokenMetaByAccount.get(source);
      const destinationMeta = tokenMetaByAccount.get(destination);
      const mint = info.mint || sourceMeta?.mint || destinationMeta?.mint || null;
      const sourceOwner = info.authority || sourceMeta?.owner || null;
      const destinationOwner = destinationMeta?.owner || null;
      const tokenAmount = info.tokenAmount || {};
      const amount = tokenAmount.amount ?? info.amount;
      const decimals = tokenAmount.decimals ?? info.decimals ?? sourceMeta?.decimals ?? destinationMeta?.decimals ?? null;
      if (source && destination && sourceOwner && destinationOwner && amount != null && Number.isInteger(Number(decimals))) out.push({
        signature, instruction_index: index,
        transfer_type: parsed.type === "transferChecked" ? "spl_checked" : "spl",
        source_owner: sourceOwner, destination_owner: destinationOwner,
        source_account: source, destination_account: destination, mint,
        amount_raw: String(amount), decimals: Number(decimals), slot: Number(tx.slot || 0),
        block_time: tx.blockTime ? new Date(Number(tx.blockTime) * 1000).toISOString() : null,
        evidence: { source: "parsed_spl_transfer", confidence: "parsed" }
      });
    }
  };
  for (let i = 0; i < (tx?.transaction?.message?.instructions || []).length; i++) {
    addIx(tx.transaction.message.instructions[i], i * 10000);
  }
  for (const group of tx?.meta?.innerInstructions || []) for (let j = 0; j < (group.instructions || []).length; j++) {
    addIx(group.instructions[j], Number(group.index || 0) * 10000 + j + 1);
  }
  return out;
}
function rawTransaction(signature: string, tx: any) {
  const keys = accountKeys(tx);
  return {
    signature, slot: Number(tx.slot || 0),
    block_time: tx.blockTime ? new Date(Number(tx.blockTime) * 1000).toISOString() : null,
    transaction_version: String(tx.version ?? "legacy"),
    program_ids: [...txPrograms(tx, keys)],
    raw_payload: { source: "trench-headless-worker", payload_kind: "jsonParsed_rpc_transaction", meta_err: tx.meta?.err ?? null, program_event_logs: (tx.meta?.logMessages || []).filter((x: string) => x.startsWith("Program data: ")).slice(0,40) }
  };
}

async function syncHistoricalCandles() {
  const targetStart = Math.floor(Date.now() / 1000) - 30 * 86400;
  const queue = await db("trench_worker_get_market_history_queue", { p_limit: 5 });
  const results: any[] = [];
  for (const pool of (Array.isArray(queue) ? queue : [])) {
    const params = new URLSearchParams({ aggregate: "1", limit: "1000", currency: "usd", token: String(pool.token_mint) });
    if (pool.next_before_timestamp && Number(pool.next_before_timestamp) > targetStart) params.set("before_timestamp", String(pool.next_before_timestamp));
    const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${encodeURIComponent(pool.pool_address)}/ohlcv/hour?${params.toString()}`;
    try {
      const r = await fetch(url, { headers: { accept: "application/json;version=20230302" }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) {
        const error = `geckoterminal_http_${r.status}`;
        await db("trench_worker_save_market_history", { p_pool_address: pool.pool_address, p_token_mint: pool.token_mint, p_dex_id: pool.dex_id, p_candles: [], p_oldest_timestamp: null, p_target_start_timestamp: targetStart, p_error: error });
        results.push({ pool: pool.pool_address, ok: false, error });
        continue;
      }
      const payload = await r.json();
      const candles = payload?.data?.attributes?.ohlcv_list || [];
      const timestamps = candles.map((c: any[]) => Number(c?.[0])).filter((n: number) => Number.isFinite(n) && n > 0);
      const oldest = timestamps.length ? Math.min(...timestamps) : null;
      const saved = await db("trench_worker_save_market_history", { p_pool_address: pool.pool_address, p_token_mint: pool.token_mint, p_dex_id: pool.dex_id, p_candles: candles, p_oldest_timestamp: oldest, p_target_start_timestamp: targetStart, p_error: null });
      results.push({ pool: pool.pool_address, ok: true, received: candles.length, saved: saved?.saved ?? null, completed: saved?.completed ?? false });
    } catch (e) {
      const error = String((e as any)?.message || e).slice(0, 250);
      try { await db("trench_worker_save_market_history", { p_pool_address: pool.pool_address, p_token_mint: pool.token_mint, p_dex_id: pool.dex_id, p_candles: [], p_oldest_timestamp: null, p_target_start_timestamp: targetStart, p_error: error }); } catch {}
      results.push({ pool: pool.pool_address, ok: false, error });
    }
  }
  return { ok: true, attempted: results.length, saved: results.filter(x => x.ok).reduce((n, x) => n + Number(x.saved || 0), 0), results };
}

async function runWorker() {
  rpcCalls = 0;
  const secrets = await db("trench_worker_get_secrets", {});
  if (!secrets?.ingest_secret || !secrets?.dashboard_origin) throw new Error("worker_secrets_not_configured");
  const claim = await db("trench_pipeline_claim_scan", {});
  if (!claim?.allowed) return { ok: true, skipped: true, reason: claim?.reason || "scan_not_allowed", retry_at: claim?.retry_at || null };

  const cursorRows = await db("trench_worker_get_cursors", {});
  const cursors = new Map((Array.isArray(cursorRows) ? cursorRows : []).map((c: any) => [c.program_id, c]));
  const allTrades: any[] = [], allTransfers: any[] = [], allProgramEvents: any[] = [], tradeTxs: any[] = [], cursorUpdates: any[] = [];
  const processed: Record<string, string[]> = {};
  const errors: string[] = [];
  const rpcBudgetUsed = Number(claim?.control?.estimated_rpc_calls_today ?? 0);
  const rpcBudgetMax = Number(claim?.control?.max_estimated_rpc_calls_per_day ?? 300);
  const adaptiveHydrationCap = rpcBudgetMax > 0 && rpcBudgetUsed >= rpcBudgetMax * 0.75 ? 1 : 3;
  const programDefs = [{ id: PUMP, key: "pump" }, { id: PUMPSWAP, key: "pumpSwap" }];

  for (const p of programDefs) {
    const cursor: any = cursors.get(p.id);
    const options: any = { limit: 1000, commitment: "confirmed" };
    if (cursor?.last_signature) options.until = cursor.last_signature;
    const sigRows = await solana("getSignaturesForAddress", [p.id, options]);
    const selected = (Array.isArray(sigRows) ? sigRows : []).filter((s: any) => !s.err).slice(-adaptiveHydrationCap).reverse();
    if (!selected.length) continue;
    processed[p.key] = selected.map((s: any) => s.signature);
    const hydrated: any[] = [];
    for (const s of selected) {
      const tx = await solana("getTransaction", [s.signature, {
        encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 1
      }]);
      if (!tx || tx.meta?.err) continue;
      hydrated.push(tx);
      tradeTxs.push(rawTransaction(s.signature, tx));
      const decodedEvents = decodeProgramEvents(s.signature, tx);
      allProgramEvents.push(...decodedEvents);
      for (const event of decodedEvents) { const trade = eventToTrade(s.signature, tx, event); if (trade) allTrades.push(trade); }
      allTransfers.push(...transfersFromTx(s.signature, tx));
    }
    const newestProcessed = selected[selected.length - 1];
    cursorUpdates.push({
      program_id: p.id, last_signature: newestProcessed.signature,
      last_slot: Number(newestProcessed.slot || 0),
      last_block_time: newestProcessed.blockTime ? new Date(Number(newestProcessed.blockTime) * 1000).toISOString() : null,
      metadata: { source: "trench-headless-worker", signatures_seen: sigRows.length, hydrated: hydrated.length, page_size: 1000 }
    });
  }

  // Milestone 09: bounded multi-hop evidence for one buyer per scan.
  // Milestone 10: skip the optional trace when the daily RPC budget is >=75% consumed.
  let fundingWallet: string | null = null;
  const firstBuy = allTrades.find(t => t.side === "buy" && t.wallet && t.signature);
  const allowFundingTrace = rpcBudgetMax > 0 && rpcBudgetUsed < rpcBudgetMax * 0.75;
  if (firstBuy && allowFundingTrace) {
    fundingWallet = firstBuy.wallet;
    const prior = await solana("getSignaturesForAddress", [fundingWallet, {
      limit: 4, before: firstBuy.signature, commitment: "confirmed"
    }]);
    const priorRows = Array.isArray(prior) ? prior.filter((x: any) => !x.err).slice(0, 3) : [];
    for (const priorRow of priorRows) {
      const priorSig = priorRow.signature;
      if (!priorSig || tradeTxs.some((t: any) => t.signature === priorSig)) continue;
      const priorTx = await solana("getTransaction", [priorSig, {
        encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 1
      }]);
      if (priorTx && !priorTx.meta?.err) {
        tradeTxs.push(rawTransaction(priorSig, priorTx));
        allTransfers.push(...transfersFromTx(priorSig, priorTx));
      }
    }
  }

  const uniqueTrades = [...new Map(allTrades.map(t => [t.id, t])).values()];
  const scan = {
    ok: true, worker: "trench-headless-worker", trades: uniqueTrades,
    programEvents: allProgramEvents.map(e => ({signature:e.signature,program_id:e.programId,event_index:e.eventIndex,event_name:e.eventName,event_time:e.eventTime,slot:e.slot,idl_sha:e.idlSha,event_source:e.eventSource,event_payload:{fields:e.fields,complete:e.complete,idl_source:e.idlSource,discriminator:e.discriminator}})),
    cursors: cursorUpdates,
    processedSignatures: processed, transfersDecoded: allTransfers.length, signaturesSeen: Object.values(processed).reduce((n, a) => n + a.length, 0),
    hydratedTransactions: tradeTxs.length, adaptiveHydrationCap, fundingTraceEnabled: allowFundingTrace, errors, provider: "Solana RPC",
    normalization: { version: "official-anchor-idl-events-v1+bounded-funding-lineage-v2+adaptive-rpc-v1", source: "Pump.fun and PumpSwap Anchor event discriminators and Borsh payloads", idls:{pump:{idlSha:OFFICIAL_EVENT_IDL.pumpIdlSha,source:OFFICIAL_EVENT_IDL.pumpSource},pumpSwap:{idlSha:OFFICIAL_EVENT_IDL.ammIdlSha,source:OFFICIAL_EVENT_IDL.ammSource}}, fallback_balance_delta_trade_decoding:false },
    marketData: {}, solUsd: null
  };

  const ingestResponse = await fetch(INGEST_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "Origin": secrets.dashboard_origin,
      "x-trench-ingest-secret": secrets.ingest_secret
    },
    body: JSON.stringify({ scan }), signal: AbortSignal.timeout(45000)
  });
  const ingestText = await ingestResponse.text();
  if (!ingestResponse.ok) throw new Error(`ingest_http_${ingestResponse.status}: ${ingestText.slice(0,700)}`);
  const ingestResult = ingestText ? JSON.parse(ingestText) : {};

  // Persist funding-history transactions before their transfer rows to satisfy the raw-transaction FK.
  const fundingOnlyTxs = tradeTxs.filter(t => !uniqueTrades.some(x => x.signature === t.signature));
  if (fundingOnlyTxs.length) await db("trench_intelligence_ingest_batch", {
    p_transactions: fundingOnlyTxs, p_trades: [], p_cursors: [], p_run: {}
  });
  if (allTransfers.length) await db("trench_intelligence_ingest_transfers", { p_transfers: allTransfers });
  const funding = await db("trench_wallet_funding_refresh", { p_lookback_hours: 168 });
  const record = await db("trench_pipeline_record_scan", {
    p_status: "success", p_estimated_rpc_calls: rpcCalls, p_error: null, p_retry_after_seconds: null
  });
  let historicalMarketData: any = { ok: false, error: "not_run" };
  try { historicalMarketData = await syncHistoricalCandles(); }
  catch (e) { historicalMarketData = { ok: false, error: String((e as any)?.message || e).slice(0, 250) }; }
  return {
    ok: true, worker: "trench-headless-worker-v2-idl", rpc_calls: rpcCalls, authoritative_events: allProgramEvents.length, historical_market_data: historicalMarketData,
    signatures_processed: Object.values(processed).reduce((n, a) => n + a.length, 0),
    transactions_hydrated: tradeTxs.length, decoded_trades: uniqueTrades.length,
    transfers_decoded: allTransfers.length, funding_wallet_traced: fundingWallet,
    funding, ingest: { ok: ingestResult.ok, accepted_trades: ingestResult.accepted_trades, risk_checks: ingestResult.risk_checks },
    control: record
  };
}

async function runDecodeTest(signature:string) {
  rpcCalls=0;
  if(!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(signature))return {ok:false,error:"invalid_signature"};
  const tx=await solana("getTransaction",[signature,{encoding:"jsonParsed",commitment:"confirmed",maxSupportedTransactionVersion:1}]);
  if(!tx)return {ok:false,error:"transaction_not_found",rpc_calls:rpcCalls};
  const events=decodeProgramEvents(signature,tx),trades=events.map(e=>eventToTrade(signature,tx,e)).filter(Boolean);
  return {ok:true,test_only:true,rpc_calls:rpcCalls,event_count:events.length,trade_count:trades.length,events:events.map(e=>({eventName:e.eventName,programId:e.programId,eventIndex:e.eventIndex,complete:e.complete,fields:e.fields,idlSha:e.idlSha,eventSource:e.eventSource})),trades};
}
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return response({ ok: false, error: "POST only" }, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return response({ ok: false, error: "worker_database_secrets_missing" }, 503);
  try {
    const secrets = await db("trench_worker_get_secrets", {});
    const supplied = req.headers.get("x-trench-worker-secret") || "";
    if (!secrets?.ingest_secret || supplied !== secrets.ingest_secret) return response({ ok: false, error: "unauthorized_worker" }, 401);
    const payload=await req.json().catch(()=>({}));
    const result = payload?.test_signature ? await runDecodeTest(String(payload.test_signature)) : await runWorker();
    return response(result);
  } catch (e) {
    const message = String((e as any)?.message || e);
    const rateLimited = Boolean((e as any)?.rateLimited) || message.includes("429") || message.includes("RATE_LIMITED");
    try {
      await db("trench_pipeline_record_scan", {
        p_status: rateLimited ? "rate_limited" : "failed",
        p_estimated_rpc_calls: rpcCalls, p_error: message.slice(0, 500),
        p_retry_after_seconds: rateLimited ? 900 : null
      });
    } catch {}
    return response({ ok: false, error: message.slice(0, 700), rpc_calls: rpcCalls, rate_limited: rateLimited }, 500);
  }
});