const json=(res,status,body)=>res.status(status).json(body);
const rules=[
  {host:"api.coinpaprika.com",methods:["GET"],paths:[/^\/v1\/tickers$/, /^\/v1\/tickers\/[a-z0-9-]+\/historical$/],cache:"s-maxage=300, stale-while-revalidate=900"},
  {host:"api.alternative.me",methods:["GET"],paths:[/^\/fng\/$/],cache:"s-maxage=3600, stale-while-revalidate=7200"},
  {host:"api.blockchain.info",methods:["GET"],paths:[/^\/charts\/market-price$/],cache:"s-maxage=86400, stale-while-revalidate=172800"},
  {host:"api.binance.com",methods:["GET"],paths:[/^\/api\/v3\/klines$/, /^\/api\/v3\/exchangeInfo$/],cache:"s-maxage=60, stale-while-revalidate=180"},
  {host:"api.exchange.coinbase.com",methods:["GET"],paths:[/^\/products\/BTC-USD\/candles$/],cache:"s-maxage=3600, stale-while-revalidate=7200"},
  {host:"api.dexscreener.com",methods:["GET"],paths:[/^\/latest\/dex\/search$/, /^\/token-pairs\/v1\/[a-z0-9-]+\/[A-Za-z0-9]+$/],cache:"s-maxage=30, stale-while-revalidate=60"},
  {host:"api.geckoterminal.com",methods:["GET"],paths:[/^\/api\/v2\/networks\/[a-z0-9-]+\/pools\/[A-Za-z0-9]+\/ohlcv\/day$/],cache:"s-maxage=1800, stale-while-revalidate=3600"},
  {host:"api.mainnet-beta.solana.com",methods:["POST"],paths:[/^\/$/],cache:"no-store"}
];
export default async function handler(req,res){
  if(!["GET","POST"].includes(req.method))return json(res,405,{error:"Method not allowed"});
  const raw=String(req.query?.url||"");
  if(!raw||raw.length>2048)return json(res,400,{error:"A provider URL is required."});
  let target;try{target=new URL(raw);}catch{return json(res,400,{error:"Invalid provider URL."});}
  if(target.protocol!=="https:"||target.username||target.password||target.port)return json(res,400,{error:"Only standard HTTPS provider URLs are permitted."});
  const rule=rules.find(x=>x.host===target.hostname&&x.methods.includes(req.method)&&x.paths.some(p=>p.test(target.pathname)));
  if(!rule)return json(res,403,{error:"Provider host, path or method is not allow-listed."});
  if(req.method==="POST"){
    const method=req.body?.method;
    if(target.hostname!=="api.mainnet-beta.solana.com"||!["getTokenAccountsByOwner","getAccountInfo","getTokenSupply","getTokenLargestAccounts"].includes(method))return json(res,403,{error:"Only public Solana token-account and mint metadata reads are permitted."});
  }
  try{
    const headers={accept:"application/json"};
    if(req.method==="POST")headers["content-type"]="application/json";
    const response=await fetch(target.toString(),{method:req.method,headers,body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,signal:AbortSignal.timeout(15000)});
    const text=await response.text();
    let data;try{data=JSON.parse(text);}catch{return json(res,502,{error:"Provider returned a non-JSON response."});}
    if(!response.ok)return json(res,response.status,{error:"Provider request failed.",provider_status:response.status,provider:data});
    res.setHeader("Cache-Control",rule.cache);
    res.setHeader("X-Data-Source",target.hostname);
    return json(res,200,data);
  }catch(error){return json(res,503,{error:"Provider request unavailable.",detail:String(error?.message||error).slice(0,160)});}
}