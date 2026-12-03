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
    const pendingResponse = await db("mc_forecast_trials?select=id,subject_key,subject_type,horizon_hours,model_version,probability_up,probability_down,probability_flat,feature_snapshot&status=eq.pending&target_at=lte." + encodeURIComponent(new Date().toISOString()) + "&order=target_at.asc&limit=100");
    if (!pendingResponse.ok) throw new Error("Could not read pending forecast trials: HTTP " + pendingResponse.status);
    const pending = await pendingResponse.json();
    let resolved = 0, skipped = 0;
    for (const trial of pending) {
      if (trial.subject_type !== "token" || !trial.feature_snapshot?.reference_price_usd) { skipped++; continue; }
      const mint = encodeURIComponent(trial.subject_key);
      const marketResponse = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
      if (!marketResponse.ok) { skipped++; continue; }
      const market = await marketResponse.json();
      const pairs = (market.pairs || []).filter(p => Number(p?.priceUsd) > 0);
      pairs.sort((a,b) => Number(b?.liquidity?.usd || 0) - Number(a?.liquidity?.usd || 0));
      const currentPrice = Number(pairs[0]?.priceUsd);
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

    const metricsResponse = await db("mc_forecast_trials?select=model_version,subject_type,horizon_hours,probability_up,probability_down,probability_flat,outcome_label,brier_score&status=eq.resolved&visibility=eq.public&limit=5000");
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
        const write = await db("mc_forecast_model_metrics", { method:"POST", headers:{prefer:"return=minimal"}, body:JSON.stringify({model_version,subject_type,horizon_hours:Number(horizon),sample_count:rows.length,directional_accuracy:accuracy,brier_score:brier,baseline_brier_score:baseline,calibration_error:calibration,metrics:{evaluation:"public resolved trials only",up_probability_mae:calibration}})});
        if (write.ok) metricsWritten++;
      }
    }
    return res.status(200).json({ checked: pending.length, resolved, skipped, public_metric_groups_written: metricsWritten, note: "Resolution uses the most liquid DexScreener pair at evaluation time. It does not infer a price path between forecast and target timestamps." });
  } catch (error) {
    return res.status(502).json({ error: "Forecast resolution failed.", detail: String(error).slice(0, 300) });
  }
}
