export const config = { maxDuration: 60 };

import { runResearchEvaluation } from "../../lib/research-evaluate.js";
import { submitForecast } from "../../lib/forecast-submit.js";
import { syncTrenchWalletActivity } from "../../lib/trench-wallet-sync.js";

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const secret = process.env.CRON_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !supabaseUrl || !serviceKey) return res.status(503).json({ error: "Forecast resolver is not configured." });
  if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: "Unauthorized" });

  const base = new URL(supabaseUrl);
  if (base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co")) return res.status(500).json({ error: "Invalid Supabase project URL." });
  const headers = { authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "content-type": "application/json" };
  const db = (path, init = {}) => fetch(`${base.origin}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: AbortSignal.timeout(20000) });

  try {
    let wallet_sync = null;
    if (!(req.method === "POST" && req.body?.action === "submit")) {
      try { wallet_sync = await syncTrenchWalletActivity(db); }
      catch (syncError) { wallet_sync = { status: "failed", error: String(syncError?.message || syncError).slice(0, 240) }; }
    }
    if (req.method === "POST" && req.body?.action === "submit") {
      const result = await submitForecast(db, req.body);
      return res.status(202).json(result);
    }
    const pendingResponse = await db("mc_forecast_trials?select=id,subject_key,subject_type,horizon_hours,model_version,probability_up,probability_down,probability_flat,feature_snapshot,target_at,confidence_level&status=eq.pending&target_at=lte." + encodeURIComponent(new Date().toISOString()) + "&order=target_at.asc&limit=100");
    if (!pendingResponse.ok) throw new Error("Could not read pending forecast trials: HTTP " + pendingResponse.status);
    const pending = await pendingResponse.json();
    const tokenMints = [...new Set(pending.filter(t=>t.subject_type==="token").map(t=>t.subject_key))].slice(0,100);
    let snapshots = [];
    if (tokenMints.length) {
      const mintFilter = "in.(" + tokenMints.map(m=>"\"" + String(m).replace(/"/g,"") + "\"").join(",") + ")";
      const snapshotResponse = await db("mc_token_market_snapshots?select=chain,mint,observed_at,price_usd,liquidity_usd&mint=" + encodeURIComponent(mintFilter) + "&order=observed_at.asc&limit=10000");
      if (!snapshotResponse.ok) throw new Error("Could not read target-time market snapshots: HTTP " + snapshotResponse.status);
      snapshots = await snapshotResponse.json();
    }
    let resolved = 0, skipped = 0, invalidated = 0;
    for (const trial of pending) {
      if (trial.subject_type !== "token" || !trial.feature_snapshot?.reference_price_usd) { skipped++; continue; }
      const targetAt = new Date(trial.target_at);
      const toleranceHours = trial.horizon_hours <= 6 ? (trial.horizon_hours === 1 ? 2 : 4) : 36;
      const targetSnapshot = snapshots
        .filter(s=>s.mint===trial.subject_key && Number(s.price_usd)>0 && new Date(s.observed_at)>=targetAt && new Date(s.observed_at)<=new Date(targetAt.getTime()+toleranceHours*3600000))
        .sort((a,b)=>new Date(a.observed_at)-new Date(b.observed_at))[0];
      if (!targetSnapshot) {
        if (Date.now() > targetAt.getTime() + 48*3600000) {
          const invalid = await db("mc_forecast_trials?id=eq."+trial.id,{method:"PATCH",headers:{prefer:"return=minimal"},body:JSON.stringify({status:"invalid",confidence_level:"abstain"})});
          if (!invalid.ok) throw new Error("Could not mark stale forecast invalid: HTTP "+invalid.status);
          invalidated++;
        } else skipped++;
        continue;
      }
      const currentPrice = Number(targetSnapshot.price_usd);
      const referencePrice = Number(trial.feature_snapshot.reference_price_usd);
      if (!currentPrice || !referencePrice) { skipped++; continue; }
      const returnPct = (currentPrice / referencePrice - 1) * 100;
      const flatBand = Number(trial.feature_snapshot.flat_band_pct || 1);
      const outcome = returnPct > flatBand ? "up" : returnPct < -flatBand ? "down" : "flat";
      const probs = [Number(trial.probability_up), Number(trial.probability_down), Number(trial.probability_flat)];
      const brier = probs.every(Number.isFinite) ? probs.reduce((sum,p,i) => sum + (p - (["up","down","flat"][i] === outcome ? 1 : 0)) ** 2, 0) / 3 : null;
      const patch = await db("mc_forecast_trials?id=eq." + trial.id, {
        method: "PATCH",
        headers: { prefer: "return=minimal" },
        body: JSON.stringify({ status: "resolved", outcome_return_pct: returnPct, outcome_label: outcome, brier_score: brier })
      });
      if (!patch.ok) throw new Error("Could not resolve forecast " + trial.id + ": HTTP " + patch.status);
      resolved++;
    }

    const metricsResponse = await db("mc_forecast_trials?select=model_version,subject_type,horizon_hours,probability_up,probability_down,probability_flat,outcome_label,brier_score&status=eq.resolved&limit=5000");
    let metricsWritten = 0;
    if (metricsResponse.ok) {
      const trials = await metricsResponse.json();
      const groups = new Map();
      for (const t of trials) {
        const key = [t.model_version,t.subject_type,t.horizon_hours].join("|");
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(t);
      }
      for (const [key, rows] of groups) {
        if (rows.length < 30) continue;
        const [model_version,subject_type,horizon] = key.split("|");
        const accuracy = rows.filter(t => {
          const ps = [Number(t.probability_up),Number(t.probability_down),Number(t.probability_flat)];
          return ["up","down","flat"][ps.indexOf(Math.max(...ps))] === t.outcome_label;
        }).length / rows.length;
        const brierRows = rows.filter(t => Number.isFinite(Number(t.brier_score)));
        const brier = brierRows.length ? brierRows.reduce((s,t)=>s+Number(t.brier_score),0)/brierRows.length : null;
        const prior = ["up","down","flat"].map(label=>rows.filter(t=>t.outcome_label===label).length/rows.length);
        const baseline = rows.reduce((s,t)=>s+prior.reduce((z,p,i)=>z+(p-(["up","down","flat"][i]===t.outcome_label?1:0))**2,0)/3,0)/rows.length;
        const upBins = rows.map(t=>({p:Number(t.probability_up),y:t.outcome_label==="up"?1:0})).filter(x=>Number.isFinite(x.p));
        const calibration = upBins.length ? upBins.reduce((s,x)=>s+Math.abs(x.p-x.y),0)/upBins.length : null;
        const write = await db("mc_forecast_model_metrics?on_conflict=model_version,subject_type,horizon_hours", { method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({model_version,subject_type,horizon_hours:Number(horizon),sample_count:rows.length,directional_accuracy:accuracy,brier_score:brier,baseline_brier_score:baseline,calibration_error:calibration,visibility:"private",metrics:{evaluation:"resolved trials only; private research ledger",up_probability_mae:calibration}})});
        if (write.ok) metricsWritten++;
      }
    }
    const research = await runResearchEvaluation(db);
    return res.status(200).json({ checked: pending.length, resolved, skipped, invalidated_for_missing_target_snapshot: invalidated, forecast_metric_groups_written: metricsWritten, wallet_sync, research, note: "Forecasts are scored against the first observed market snapshot at or after their target time. Intraday forecasts require a snapshot within a strict target-time tolerance; missing target-time evidence is never replaced with the latest price." });
  } catch (error) {
    return res.status(502).json({ error: "Forecast resolution failed.", detail: String(error).slice(0, 300) });
  }
}
