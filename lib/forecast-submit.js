const HORIZONS=new Set([1,6,24,72,168]);
const finite=v=>v==null||v===""||!Number.isFinite(Number(v))?null:Number(v);
const clean=(v,n=160)=>typeof v==="string"&&v.trim()?v.trim().slice(0,n):null;
export async function submitForecast(db,body){
  const subjectKey=clean(body.subject_key),modelVersion=clean(body.model_version,80),subjectType=clean(body.subject_type,20)||"token",horizon=Number(body.horizon_hours);
  if(!subjectKey||!modelVersion||subjectType!=="token"||!HORIZONS.has(horizon))throw new Error("A token subject, model_version and supported horizon are required.");
  const reasons=[],evidence=body.evidence&&typeof body.evidence==="object"?body.evidence:{};
  const training=Number(evidence.training_sample_count||0),calibration=Number(evidence.calibration_sample_count||0),coverage=Number(evidence.feature_coverage||0);
  if(training<100)reasons.push("training_sample_count_below_100");
  if(calibration<30)reasons.push("calibration_sample_count_below_30");
  if(!Number.isFinite(coverage)||coverage<0.8)reasons.push("feature_coverage_below_80_percent");
  if(Number(evidence.missing_critical_features||0)>0)reasons.push("critical_features_missing");
  if(evidence.walk_forward_passed!==true)reasons.push("walk_forward_validation_not_passed");
  if(evidence.leakage_check_passed!==true)reasons.push("leakage_check_not_passed");
  const probs=[finite(body.probability_up),finite(body.probability_down),finite(body.probability_flat)];
  if(probs.some(p=>p===null||p<0||p>1)||Math.abs(probs.reduce((s,p)=>s+(p||0),0)-1)>0.02)reasons.push("probability_vector_invalid_or_not_normalized");
  const snapResponse=await db("mc_token_market_snapshots?select=chain,mint,observed_at,price_usd,liquidity_usd&mint=eq."+encodeURIComponent(subjectKey)+"&order=observed_at.desc&limit=1");
  if(!snapResponse.ok)throw new Error("Could not read latest market snapshot: HTTP "+snapResponse.status);
  const snaps=await snapResponse.json(),snapshot=snaps[0];
  if(!snapshot||!(Number(snapshot.price_usd)>0))reasons.push("no_observed_reference_price");
  const maxAge=horizon===1?30:horizon===6?60:1440,age=snapshot?Math.max(0,(Date.now()-new Date(snapshot.observed_at).getTime())/60000):Infinity;
  if(!Number.isFinite(age)||age>maxAge)reasons.push("reference_snapshot_stale_for_horizon");
  if(reasons.length){
    const response=await db("mc_forecast_abstentions",{method:"POST",headers:{prefer:"return=representation"},body:JSON.stringify({subject_key:subjectKey,subject_type:subjectType,horizon_hours:horizon,model_version:modelVersion,reasons,evidence:{...evidence,reference_snapshot_age_minutes:Number.isFinite(age)?age:null},visibility:"private"})});
    const saved=await response.json().catch(()=>null);
    if(!response.ok)throw new Error("Could not record abstention: HTTP "+response.status);
    return {status:"ABSTAIN",reasons,abstention_recorded:Array.isArray(saved)&&saved.length>0,note:"No probabilities were published or scored because evidence did not pass the minimum quality gates."};
  }
  const now=new Date(),confidence=Math.max(...probs)>=0.75?"high":"medium";
  const trial={subject_key:subjectKey,subject_type:subjectType,horizon_hours:horizon,generated_at:now.toISOString(),target_at:new Date(now.getTime()+horizon*3600000).toISOString(),model_version:modelVersion,probability_up:probs[0],probability_down:probs[1],probability_flat:probs[2],expected_return_pct:finite(body.expected_return_pct),confidence_level:confidence,status:"pending",feature_snapshot:{reference_price_usd:Number(snapshot.price_usd),reference_liquidity_usd:finite(snapshot.liquidity_usd),reference_observed_at:snapshot.observed_at,chain:snapshot.chain,flat_band_pct:finite(body.flat_band_pct)??1},evidence:{...evidence,reference_snapshot_age_minutes:age},visibility:"private"};
  const savedResponse=await db("mc_forecast_trials",{method:"POST",headers:{prefer:"return=representation"},body:JSON.stringify(trial)});
  const result=await savedResponse.json().catch(()=>null);
  if(!savedResponse.ok)throw new Error("Could not save forecast trial: HTTP "+savedResponse.status+" "+JSON.stringify(result).slice(0,200));
  return {status:"PENDING_REAL_OUTCOME",trial_id:Array.isArray(result)?result[0]?.id:null,confidence,note:"Prediction is private and will be scored only against an observed market snapshot at or after its target time."};
}
