const BASE="https://api.crypto.com/exchange/v1/public";
const ALLOWED=new Set(["instruments","tickers","book","trades","candlestick"]);
const TIMEFRAMES=new Set(["1m","5m","15m","30m","1h","2h","4h","12h","1D","7D","14D","1M"]);
const symbolOk=v=>typeof v==="string"&&/^[A-Z0-9_:.\-]{2,40}$/.test(v);
export default async function handler(req,res){
 if(req.method!=="GET"){res.setHeader("Allow","GET");return res.status(405).json({error:"Method not allowed"});}
 const action=String(req.query.action||"tickers");if(!ALLOWED.has(action))return res.status(400).json({error:"Unsupported market-data action."});
 const p=new URLSearchParams();
 if(["book","trades","candlestick"].includes(action)){const s=String(req.query.instrument_name||"");if(!symbolOk(s))return res.status(400).json({error:"Valid instrument_name required."});p.set("instrument_name",s);}
 if(action==="book"){const d=String(req.query.depth||"10");if(!["5","10","20","50"].includes(d))return res.status(400).json({error:"Depth must be 5, 10, 20 or 50."});p.set("depth",d);}
 if(action==="trades"){p.set("count",String(Math.min(150,Math.max(1,Number(req.query.count)||50))));}
 if(action==="candlestick"){const tf=String(req.query.timeframe||"1h");if(!TIMEFRAMES.has(tf))return res.status(400).json({error:"Unsupported timeframe."});p.set("timeframe",tf);p.set("count",String(Math.min(500,Math.max(1,Number(req.query.count)||200))));}
 if(action==="tickers"&&req.query.instrument_name){const a=String(req.query.instrument_name).split(",").slice(0,100);if(!a.every(symbolOk))return res.status(400).json({error:"Invalid instrument list."});p.set("instrument_name",a.join(","));}
 const url=BASE+"/get-"+action+(p.size?"?"+p.toString():"");
 try{const r=await fetch(url,{headers:{accept:"application/json"},signal:AbortSignal.timeout(12000)});const body=await r.json();if(!r.ok||String(body?.code)!=="0")return res.status(r.status===429?429:502).json({error:body?.message||"Crypto.com market-data request failed.",provider_code:body?.code??null});res.setHeader("Cache-Control",action==="instruments"?"s-maxage=900, stale-while-revalidate=1800":"s-maxage=3, stale-while-revalidate=5");return res.status(200).json({provider:"Crypto.com Exchange",endpoint:"public/get-"+action,source_url:url,retrieved_at:new Date().toISOString(),delay_status:"exchange_timestamped",data:body?.result?.data??body?.result??[]});}
 catch(e){return res.status(503).json({error:"Crypto.com market data unavailable.",detail:String(e?.message||e).slice(0,180)});}
}
