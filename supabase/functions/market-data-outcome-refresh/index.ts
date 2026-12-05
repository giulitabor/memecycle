const SUPABASE_URL=Deno.env.get("SUPABASE_URL")??"";
const SERVICE_ROLE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"";
function response(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});}
async function rpc(name:string,args:Record<string,unknown>={}){
 const headers:Record<string,string>={"content-type":"application/json","apikey":SERVICE_ROLE_KEY,"content-profile":"public","accept-profile":"public"};
 if(!SERVICE_ROLE_KEY.startsWith("sb_secret_"))headers.authorization=`Bearer ${SERVICE_ROLE_KEY}`;
 const r=await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`,{method:"POST",headers,body:JSON.stringify(args),signal:AbortSignal.timeout(42000)});
 const body=await r.text();if(!r.ok)throw new Error(`rpc_${name}_${r.status}: ${body.slice(0,800)}`);return body?JSON.parse(body):null;
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return response({ok:true});
 if(req.method!=="POST")return response({ok:false,error:"method_not_allowed"},405);
 try{
  const secret=await rpc("trench_worker_get_secrets",{});
  if(!secret?.ingest_secret||req.headers.get("x-trench-worker-secret")!==secret.ingest_secret)return response({ok:false,error:"unauthorized"},401);
  const started=new Date().toISOString();
  const result=await rpc("mc_market_data_refresh_outcomes",{});
  return response({ok:true,started_at:started,finished_at:new Date().toISOString(),result,synthetic_data:false,interpolation:false});
 }catch(e){return response({ok:false,error:String((e as any)?.message||e).slice(0,1200)},500);}
});
