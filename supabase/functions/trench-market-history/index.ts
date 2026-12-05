const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
async function db(name: string, args: Record<string, unknown> = {}) {
  const headers: Record<string,string> = {
    "Content-Type":"application/json","apikey":SERVICE_ROLE_KEY,
    "Content-Profile":"public","Accept-Profile":"public"
  };
  if (!SERVICE_ROLE_KEY.startsWith("sb_secret_")) headers.Authorization = `Bearer ${SERVICE_ROLE_KEY}`;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method:"POST",headers,body:JSON.stringify(args),signal:AbortSignal.timeout(15000)
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`db_${name}_${r.status}: ${body.slice(0,500)}`);
  return body ? JSON.parse(body) : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return response({ok:true});
  if (req.method !== "POST") return response({ok:false,error:"method_not_allowed"},405);
  try {
    const secrets = await db("trench_worker_get_secrets",{});
    const supplied = req.headers.get("x-trench-worker-secret") || "";
    if (!secrets?.ingest_secret || supplied !== secrets.ingest_secret) return response({ok:false,error:"unauthorized"},401);
    const queue = await db("trench_worker_get_market_history_queue",{p_limit:10});
    if (!Array.isArray(queue) || queue.length===0) return response({ok:true,skipped:true,reason:"history_queue_empty"});
    const targetStart = Math.floor(Date.now()/1000)-90*86400;
    const results: any[] = [];
    for (let index=0; index<queue.length; index++) {
      const pool=queue[index];
      const params = new URLSearchParams({aggregate:"1",limit:"1000",currency:"usd",token:String(pool.token_mint)});
      if (pool.next_before_timestamp && Number(pool.next_before_timestamp)>targetStart) params.set("before_timestamp",String(pool.next_before_timestamp));
      const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${encodeURIComponent(pool.pool_address)}/ohlcv/hour?${params.toString()}`;
      try {
        const upstream = await fetch(url,{headers:{accept:"application/json;version=20230302"},signal:AbortSignal.timeout(12000)});
        if (!upstream.ok) {
          const error = `geckoterminal_http_${upstream.status}`;
          await db("trench_worker_save_market_history",{
            p_pool_address:pool.pool_address,p_token_mint:pool.token_mint,p_dex_id:pool.dex_id,
            p_candles:[],p_oldest_timestamp:null,p_target_start_timestamp:targetStart,p_error:error
          });
          results.push({pool:pool.pool_address,ok:false,error});
          if (upstream.status===429) break;
        } else {
          const payload = await upstream.json();
          const candles = payload?.data?.attributes?.ohlcv_list || [];
          const timestamps = candles.map((c:any[])=>Number(c?.[0])).filter((n:number)=>Number.isFinite(n)&&n>0);
          const oldest = timestamps.length ? Math.min(...timestamps) : null;
          const saved = await db("trench_worker_save_market_history",{
            p_pool_address:pool.pool_address,p_token_mint:pool.token_mint,p_dex_id:pool.dex_id,
            p_candles:candles,p_oldest_timestamp:oldest,p_target_start_timestamp:targetStart,p_error:null
          });
          results.push({pool:pool.pool_address,ok:true,received:candles.length,oldest_timestamp:oldest,
            saved:saved?.saved??0,completed:saved?.completed??false});
        }
      } catch (e) {
        const error=String((e as any)?.message||e).slice(0,250);
        await db("trench_worker_save_market_history",{
          p_pool_address:pool.pool_address,p_token_mint:pool.token_mint,p_dex_id:pool.dex_id,
          p_candles:[],p_oldest_timestamp:null,p_target_start_timestamp:targetStart,p_error:error
        });
        results.push({pool:pool.pool_address,ok:false,error});
      }
      if(index<queue.length-1) await new Promise(resolve=>setTimeout(resolve,3000));
    }
    return response({ok:true,attempted:results.length,saved:results.filter(x=>x.ok).reduce((n,x)=>n+Number(x.saved||0),0),results});
  } catch (e) {
    return response({ok:false,error:String((e as any)?.message||e).slice(0,700)},500);
  }
});
