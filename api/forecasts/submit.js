const HORIZONS = new Set([1,6,24,72,168]);
const finite = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const clean = (v,n=160) => typeof v==="string" && v.trim() ? v.trim().slice(0,n) : null;

export default async function handler(req,res) {
  if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"});}
  const secret=process.env.CRON_SECRET;
  const supabaseUrl=process.env.SUPABASE_URL||process.env.VITE_SUPABASE_URL;
  const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret||!supabaseUrl||!serviceKey)return res.status(503).json({error:"Forecast submission is not configured."});
  if(req.headers.authorization!=="Bearer "+secret)return res.status(401).json({error:"Unauthorized"});
  const base=new URL(supabaseUrl);
  if(base.protocol!=="https:"||!base.hostname.endsWith(".supabase.co"))return res.status(500).json({error:"Invalid Supabase project URL."});
  const headers={authorization:"Bearer "+serviceKey,apikey:serviceKey,"content-type":"application/json"};
  const db=(path,init={})=>fetch(base.origin+"/rest/v1/"+path,{...init,headers:{...headers,...(init.headers||{})},signal:AbortSignal.timeout(20000)});
  try{
    const body=req.body||{};
    const subjectKey=clean(body.subject_key), modelVersion=clean(body.model_version,80);
    const subjectType=clean(body.subject_type,20)||"token";
    const horizon=Number(body.horizon_hours);
    if(!subjectKey||!modelVersion||subjectType!=="token"||!HORIZONS.has(horizon))return res.status(400).json({error:"A token subject, model_version and supported horizon are required."});
    const reasons=[];
    const evidence=body.evidence&&typeof body.evidence==="object"?body.evidence:{};
    const training=Number(evidence.training_sample_count||0), calibration=Number(evidence.calibration_sample_count||0);
    const coverage=Number(evidence.feature_coverage||0);
    if(training<100)reasons.push("training_sample_count_below_100");
    if(calibration<30)reasons.push("calibration_sample_count_below_30");
    if(!Number.isFinite(coverage)||coverage<0.8)reasons.push("feature_coverage_below_80_percent");
    if(Number(evidence.missing_critical_features||0)>0)reasons.push("critical_features_missing");
    if(evidence.walk_forward_passed!==true)reasons.push("walk_forward_validation_not_passed");
    if(evidence.leakage_check_passed!==true)reasons.push("leakage_check_not_passed");
    const probs=[finite(body.probability_up),finite(body.probability_down),finite(body.probability_flat)];
    if(probs.some(p=>p===null||p<0||p>1)||Math.abs(probs.reduce((s,p)=>s+(p||0),0)-1)>0.02)reasons.push("probability_vector_invalid_or_not_normalized");
    const mintFilter="eq."+encodeURIComponent(subjectKey);
    const snapshotResponse=await db("mc_token_market_snapshots?select=chain,mint,observed_at,price_usd,liquidity_usd&mint="+mintFilter+"&order=observed_at.desc&limit=1");
    if(!snapshotResponse.ok)throw new Error("Could not read latest market snapshot: HTTP "+snapshotResponse.status);
    const snapshots=await snapshotResponse.json();
    const snapshot=snapshots[0];
    if(!snapshot||!(Number(snapshot.price_usd)>0))reasons.push("no_observed_reference_price");
    const maxAgeMinutes=horizon===1?30:horizon===6?60:1440;
    const ageMinutes=snapshot?Math.max(0,(Date.now()-new Date(snapshot.observed_at).getTime())/60000):Infinity;
    if(!Number.isFinite(ageMinutes)||ageMinutes>maxAgeMinutes)reasons.push("reference_snapshot_stale_for_horizon");
    if(reasons.length){
      const abstain=await db("mc_forecast_abstentions",{method:"POST",headers:{prefer:"return=representation"},body:JSON.stringify({
        subject_key:subjectKey,subject_type:subjectType,horizon_hours:horizon,model_version:modelVersion,reasons,evidence:{...evidence,reference_snapshot_age_minutes:Number.isFinite(ageMinutes)?ageMinutes:null},visibility:"private"
      })});
      const saved=await abstain.json().catch(()=>null);
      if(!abstain.ok)throw new Error("Could not record abstention: HTTP "+abstain.status);
      return res.status(202).json({status:"ABSTAIN",reasons,abstention_recorded:Array.isArray(saved)&&saved.length>0,note:"No probabilities were published or scored because evidence did not pass the minimum quality gates."});
    }
    const now=new Date();
    const confidence= Math.max(...probs)>=0.75?"high":"medium";
    const trial={
      subject_key:subjectKey,subject_type:subjectType,horizon_hours:horizon,
      generated_at:now.toISOString(),target_at:new Date(now.getTime()+horizon*3600000).toISOString(),
      model_version:modelVersion,probability_up:probs[0],probability_down:probs[1],probability_flat:probs[2],
      expected_return_pct:finite(body.expected_return_pct),confidence_level:confidence,status:"pending",
      feature_snapshot:{reference_price_usd:Number(snapshot.price_usd),reference_liquidity_usd:finite(snapshot.liquidity_usd),reference_observed_at:snapshot.observed_at,chain:snapshot.chain,flat_band_pct:finite(body.flat_band_pct)??1},
      evidence:{...evidence,reference_snapshot_age_minutes:ageMinutes},visibility:"private"
    };
    const saved=await db("mc_forecast_trials",{method:"POST",headers:{prefer:"return=representation"},body:JSON.stringify(trial)});
    const result=await saved.json().catch(()=>null);
    if(!saved.ok)throw new Error("Could not save forecast trial: HTTP "+saved.status+" "+JSON.stringify(result).slice(0,200));
    return res.status(202).json({status:"PENDING_REAL_OUTCOME",trial_id:Array.isArray(result)?result[0]?.id:null,confidence,note:"Prediction is private and will be scored only against an observed market snapshot at or after its target time."});
  }catch(error){return res.status(502).json({error:"Forecast submission failed.",detail:String(error?.message||error).slice(0,260)});}
}
