const json=(r,s,b)=>r.status(s).json(b);async function get(u,h={}){const x=await fetch(u,{headers:h,signal:AbortSignal.timeout(9000)});if(!x.ok)throw Error('HTTP '+x.status);return x.json();}
async function feeds(res){const generated_at=new Date().toISOString(),sources=[],signals=[];let market={};const jobs=await Promise.allSettled([get('https://api.coingecko.com/api/v3/global').then(x=>{market.total_market_cap_usd=x.data?.total_market_cap?.usd??null;market.market_change_24h_pct=x.data?.market_cap_change_percentage_24h_usd??null;return{name:'CoinGecko Global Market',detail:'Global market cap and 24h change; reference API, delay not guaranteed.',status:'delayed_or_unknown'}}),get('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true').then(x=>{market.btc_usd=x.bitcoin?.usd??null;market.btc_change_24h_pct=x.bitcoin?.usd_24h_change??null;return{name:'CoinGecko Bitcoin',detail:'BTC/USD reference price; delay not guaranteed and not an executable quote.',status:'delayed_or_unknown'}}),get('https://huggingface.co/api/models?sort=downloads&direction=-1&limit=8').then(rows=>{for(const m of rows.slice(0,8))signals.push({title:'Hugging Face model: '+(m.modelId||m.id),source:'Hugging Face',summary:Number(m.downloads||0).toLocaleString()+' cumulative downloads; not 24h velocity.',detail:'Last modified '+(m.lastModified||'not supplied')});return{name:'Hugging Face Registry',detail:rows.length+' public models; cumulative downloads only',status:'live'}}),get('https://api.github.com/search/repositories?q=topic%3Aai-agents&sort=updated&order=desc&per_page=10',{Accept:'application/vnd.github+json'}).then(x=>{for(const r of (x.items||[]).slice(0,6))signals.push({title:'GitHub: '+r.full_name,source:'GitHub',summary:(r.description||'No description')+' · '+Number(r.stargazers_count||0)+' stars.',detail:'Updated '+r.updated_at+'; not measured commit velocity.'});return{name:'GitHub AI-agent ecosystem',detail:(x.items||[]).length+' public repos; stars and update times only',status:'live'}}),fetch('https://export.arxiv.org/api/query?search_query=all:%22AI%20agent%22&start=0&max_results=8&sortBy=submittedDate&sortOrder=descending',{signal:AbortSignal.timeout(9000)}).then(async r=>{if(!r.ok)throw Error('HTTP '+r.status);const xml=await r.text(),entries=[...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m=>{const e=m[1];return{title:(e.match(/<title>([\s\S]*?)<\/title>/)||[])[1]?.replace(/\s+/g,' ').trim(),date:(e.match(/<published>(.*?)<\/published>/)||[])[1]}}).filter(x=>x.title);for(const a of entries)signals.push({title:'arXiv: '+a.title,source:'arXiv',summary:'Recent public AI-agent preprint search result.',detail:a.date||'Date unavailable'});return{name:'arXiv preprints',detail:entries.length+' recent query results; not peer-reviewed validation',status:'live'}})]);const names=['CoinGecko Global Market','CoinGecko Bitcoin','Hugging Face','GitHub','arXiv'];jobs.forEach((j,i)=>sources.push(j.status==='fulfilled'?j.value:{name:names[i],detail:String(j.reason?.message||j.reason),status:'unavailable'}));sources.push({name:'SEC 13F filings',detail:'Not configured: no filing parser or issuer map.',status:'not_configured'},{name:'GPU spot / hyperscaler CapEx',detail:'Not configured: no verified time-series provider.',status:'not_configured'},{name:'Credit spreads / gas / slippage',detail:'Not configured: risk inputs incomplete.',status:'not_configured'});return json(res,200,{generated_at,market,signals:signals.slice(0,30),sources,summary:{configured_sources:5,live_sources:sources.filter(s=>s.status==='live').length}});}
async function researchSummary(res) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    const anonKey = process.env.PROBABILITY_SUPABASE_API_KEY;
    if (supabaseUrl && anonKey) {
      try {
        const baseUrl = new URL(supabaseUrl);
        if (baseUrl.protocol !== "https:" || !baseUrl.hostname.endsWith(".supabase.co")) throw new Error("Research database URL failed the host safety check.");
        const edge = await fetch(baseUrl.origin + "/functions/v1/probability-dashboard-state", {
          headers: { apikey: anonKey, accept: "application/json" },
          signal: AbortSignal.timeout(15000)
        });
        const payload = await edge.json();
        if (edge.ok && payload.ok && payload.status === "connected") {
          const p = payload.paper || {}, t = payload.trench || {}, m = payload.market_data || {}, h = payload.historical_outcomes || {};
          const c = payload.counts || {};
          return json(res,200,{
            status:"connected", summary_source:"probability-dashboard-state", generated_at:payload.generated_at,
            counts:{
              market_observations:c.market_observations||0,market_candles:c.market_candles||0,market_trades:c.market_trades||0,
              market_orderbooks:c.market_orderbooks||0,market_pool_snapshots:c.market_pool_snapshots||0,
              market_authority_snapshots:c.market_authority_snapshots||0,market_candle_outcomes:c.market_candle_outcomes||0,
              market_candle_outcomes_labeled:c.market_candle_outcomes_labeled||0,
              historical_candle_samples:c.historical_candle_samples||0,historical_candle_tokens:c.historical_candle_tokens||0,
              historical_pool_total:c.historical_pool_total||0,historical_pool_completed:c.historical_pool_completed||0,
              historical_candles:c.historical_candles||0,onchain_trade_events:c.onchain_trade_events||0,
              onchain_unique_traders_in_latest_sample:c.onchain_unique_traders||0,onchain_tokens_in_latest_sample:c.onchain_tokens||0,
              trench_paper_positions:p.open_positions||0,trench_strategy_signals:p.recent_signals?.length||0,
              trench_high_confidence_clusters:payload.funding?.high_confidence_clusters||0,
              trench_clusters_3plus:payload.funding?.clusters_3plus||0,
              wallet_metric_rows:c.wallet_metric_rows||0,wallet_cluster_edges:c.wallet_cluster_edges||0,tracked_tokens:c.tracked_tokens||0,signals:c.signals||0,snapshots:c.snapshots||0,
              forecast_trials:c.forecast_trials||0,event_study_rows:c.event_study_rows||0,event_studies_resolved:0,event_studies_pending:0,event_studies_insufficient_data:0,
              wallet_profiles:payload.funding?.wallet_profiles||0,wallet_funding_links:payload.funding?.funding_links||0,wallet_funding_clusters:payload.funding?.funding_clusters||0
            },
            paper:p,worker:payload.worker,ingestion:payload.ingestion,funding:payload.funding,execution:payload.execution,
            market_data:m,historical_outcomes:h,trench:t,ingestion_sources:(m.providers||[]).map(x=>({source_key:x.provider||x.source||"market provider",provider:x.provider||x.source||"market provider",enabled:true,status:x.status||"unknown",last_success_at:x.finished_at||null,last_error:x.error||null,records_seen:x.records_seen||0})),
            last_signal_at:null,last_snapshot_at:null,methodology:{paper:"Existing trench_intelligence paper account; read-only dashboard bridge. No orders created by this page."}
          });
        }
        return json(res,200,{status:"unavailable",note:"The paper and research summary function did not return a connected state.",upstream_status:edge.status,detail:payload?.error||payload?.message||null});
      } catch(error) {
        return json(res,200,{status:"unavailable",note:"Could not reach the research dashboard function.",detail:String(error?.message||error).slice(0,180)});
      }
    }
    return json(res,200,{status:"unavailable",note:"Server-side research database credentials are not configured."});
  }
  let base;
  try { base = new URL(supabaseUrl); } catch { return json(res,503,{status:"unavailable",note:"Invalid research database URL."}); }
  if (base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co")) return json(res,503,{status:"unavailable",note:"Research database URL failed the host safety check."});
  const headers = { authorization:"Bearer "+serviceKey, apikey:serviceKey, accept:"application/json", prefer:"count=exact" };
  const read = async (path, schema = "public") => {
    const response = await fetch(base.origin+"/rest/v1/"+path,{headers:{...headers,"Accept-Profile":schema},signal:AbortSignal.timeout(9000)});
    if (!response.ok) throw new Error("Supabase read HTTP "+response.status);
    const rows = await response.json();
    const range = response.headers.get("content-range") || "";
    const countText = range.split("/")[1];
    return { rows:Array.isArray(rows)?rows:[], count:countText && countText!=="*" ? Number(countText) : null };
  };
  try {
    const [signals,snapshots,studies,eventMetrics,forecasts,forecastMetrics,walletEvents,walletMetrics,walletEdges,sourceStatus,ingestionRuns] = await Promise.all([
      read("mc_research_signals?select=event_type,received_at,chain,mint&order=received_at.desc&limit=1000"),
      read("mc_token_market_snapshots?select=chain,mint,observed_at&order=observed_at.desc&limit=5000"),
      read("mc_event_study_results?select=status,horizon_hours,event_type&limit=10000"),
      read("mc_event_study_metrics?select=event_type,horizon_hours,sample_count,positive_return_rate,mean_return_pct,median_return_pct,mean_max_favourable_pct,mean_max_adverse_pct,mean_liquidity_change_pct,pooled_alert_baseline_positive_rate,lift_vs_pooled_alert_baseline,status,methodology_version&order=horizon_hours.asc"),
      read("mc_forecast_trials?select=status&limit=10000"),
      read("mc_forecast_model_metrics?select=model_version,subject_type,horizon_hours,sample_count,directional_accuracy,brier_score,baseline_brier_score,calibration_error,evaluated_at&visibility=eq.public&order=evaluated_at.desc&limit=50"),
      read("mc_wallet_activity?select=wallet_address,occurred_at,source&order=occurred_at.desc&limit=5000"),
      read("mc_wallet_token_metrics?select=chain,mint,buy_event_count,sell_event_count,unique_buyer_wallets,cluster_adjusted_buyer_estimate,linked_wallet_clusters,top_wallet_buy_share,window_end,evidence&order=window_end.desc&limit=5000"),
      read("mc_wallet_cluster_edges?select=chain,mint,wallet_a,wallet_b,confidence,last_observed_at&order=last_observed_at.desc&limit=1000"),
      read("mc_discovery_sources?select=source_key,provider,enabled,last_success_at,last_error_at,last_error,records_seen&order=source_key.asc"),
      read("mc_ingestion_runs?select=run_type,status,error_count,started_at,finished_at,summary&order=started_at.desc&limit=30")
    ]);
    const trenchResponse = await fetch(base.origin+"/rest/v1/rpc/mc_agentic_trench_summary",{
      method:"POST",headers:{...headers,"content-type":"application/json","Content-Profile":"public","Accept-Profile":"public"},
      body:"{}",signal:AbortSignal.timeout(12000)
    });
    if(!trenchResponse.ok) throw new Error("Trench aggregate RPC HTTP "+trenchResponse.status);
    const trench = await trenchResponse.json();
    const historicalResponse = await fetch(base.origin+"/rest/v1/rpc/mc_agentic_historical_outcome_summary",{
      method:"POST",headers:{...headers,"content-type":"application/json","Content-Profile":"public","Accept-Profile":"public"},
      body:"{}",signal:AbortSignal.timeout(12000)
    });
    if(!historicalResponse.ok) throw new Error("Historical outcome aggregate RPC HTTP "+historicalResponse.status);
    const historicalOutcomes = await historicalResponse.json();
    const marketDataResponse = await fetch(base.origin+"/rest/v1/rpc/mc_market_data_summary",{
      method:"POST",headers:{...headers,"content-type":"application/json","Content-Profile":"public","Accept-Profile":"public"},
      body:"{}",signal:AbortSignal.timeout(12000)
    });
    if(!marketDataResponse.ok) throw new Error("Market data aggregate RPC HTTP "+marketDataResponse.status);
    const marketData = await marketDataResponse.json();
    const eventTypes = {};
    for (const row of signals.rows) eventTypes[row.event_type] = (eventTypes[row.event_type] || 0) + 1;
    const tokens = new Set(snapshots.rows.filter(x=>x.chain&&x.mint).map(x=>x.chain+"|"+x.mint));
    const walletSet = new Set(walletEvents.rows.map(x=>x.wallet_address).filter(Boolean));
    const onchainWallets = Number(trench?.trades?.distinct_traders || 0);
    const onchainTokens = Number(trench?.trades?.distinct_tokens || 0);
    const walletActivityTopTokens = (trench?.top_tokens || []).map(x=>({
      chain:"solana",mint:x.token_mint,buy_event_count:x.buy_events,sell_event_count:x.sell_events,
      unique_buyer_wallets:x.unique_buyers,cluster_adjusted_buyer_estimate:null,
      linked_wallet_clusters:null,buy_volume_sol:x.buy_volume_sol,sell_volume_sol:x.sell_volume_sol,
      unique_sellers:x.unique_sellers,latest_trade_at:x.latest_trade_at
    }));
    const lastOnchainTrade = trench?.trades?.latest_trade_at || null;
    const walletSourceStatus = sourceStatus.rows.map(s => ({
      source_key:s.source_key,provider:s.provider,enabled:s.enabled,
      status:s.enabled===false?"paused":s.last_error_at&&(!s.last_success_at||new Date(s.last_error_at)>new Date(s.last_success_at))?"error":s.last_success_at&&Date.now()-Date.parse(s.last_success_at)<36*3600000?"healthy":s.last_success_at?"stale":"not_seen",
      last_success_at:s.last_success_at,last_error_at:s.last_error_at,last_error:s.last_error,records_seen:s.records_seen
    }));
    const recentIngestionRuns = ingestionRuns.rows.map(r=>({run_type:r.run_type,status:r.status,error_count:r.error_count,started_at:r.started_at,finished_at:r.finished_at,errors:r.summary?.errors||r.summary?.source_errors||r.summary?.error||null}));
    const studyStatus = {resolved:0,pending:0,insufficient_data:0};
    for (const row of studies.rows) if (Object.hasOwn(studyStatus,row.status)) studyStatus[row.status]++;
    const forecastStatus = {resolved:0,pending:0,invalid:0};
    for (const row of forecasts.rows) if (Object.hasOwn(forecastStatus,row.status)) forecastStatus[row.status]++;
    const lastSignal = signals.rows[0]?.received_at || null;
    const lastSnapshot = snapshots.rows[0]?.observed_at || null;
    return json(res,200,{
      status:"connected",
      generated_at:new Date().toISOString(),
      counts:{
        signals:signals.count ?? signals.rows.length,
        snapshots:snapshots.count ?? snapshots.rows.length,
        tracked_tokens:tokens.size,
        event_study_rows:studies.count ?? studies.rows.length,
        event_studies_resolved:studyStatus.resolved,
        event_studies_pending:studyStatus.pending,
        event_studies_insufficient_data:studyStatus.insufficient_data,
        forecast_trials:forecasts.count ?? forecasts.rows.length,
        forecast_trials_resolved:forecastStatus.resolved,
        forecast_trials_pending:forecastStatus.pending,
        wallet_activity_events:walletEvents.count ?? walletEvents.rows.length,
        wallet_unique_traders_in_latest_sample:walletSet.size,
        wallet_metric_rows:walletMetrics.count ?? walletMetrics.rows.length,
        wallet_cluster_edges:walletEdges.count ?? walletEdges.rows.length,
        onchain_trade_events:Number(trench?.trades?.total_trades || 0),
        onchain_unique_traders_in_latest_sample:onchainWallets,
        onchain_tokens_in_latest_sample:onchainTokens,
        trench_wallet_profiles:Number(trench?.wallets?.profiles || 0),
        trench_active_wallets_24h:Number(trench?.wallets?.active_24h || 0),
        trench_funding_links:Number(trench?.wallets?.funding_links || 0),
        trench_high_confidence_clusters:Number(trench?.wallets?.high_confidence_clusters || 0),
        trench_clusters_3plus:Number(trench?.wallets?.clusters_3plus || 0),
        trench_trades_24h:Number(trench?.trades?.trades_24h || 0),
        trench_ingestion_runs_24h:Number(trench?.runs?.runs_24h || 0),
        trench_ingestion_successes_24h:Number(trench?.runs?.succeeded_24h || 0),
        trench_ingestion_failures_24h:Number(trench?.runs?.non_success_24h || 0),
        trench_funding_clusters:Number(trench?.wallets?.funding_clusters || 0),
        trench_coordination_candidates:Number(trench?.coordination?.candidates || 0),
        trench_risk_assessments:Number(trench?.risk?.assessments || 0),
        trench_strategy_decisions:Number(trench?.strategy?.decisions || 0),
        trench_strategy_signals:Number(trench?.paper?.signals || 0),
        trench_paper_positions:Number(trench?.paper?.open_positions || 0),
        historical_candle_samples:Number(historicalOutcomes?.hourly_candle_path?.samples || 0),
        historical_candle_tokens:Number(historicalOutcomes?.hourly_candle_path?.tokens || 0),
        historical_pool_total:Number(historicalOutcomes?.pool_backfill?.total || 0),
        historical_pool_completed:Number(historicalOutcomes?.pool_backfill?.completed || 0),
        historical_candles:Number(historicalOutcomes?.pool_backfill?.candles_saved || 0),
        market_observations:Number(marketData?.counts?.observations || 0),
        market_candles:Number(marketData?.counts?.candles || 0),
        market_trades:Number(marketData?.counts?.trades || 0),
        market_orderbooks:Number(marketData?.counts?.orderbooks || 0),
        market_pool_snapshots:Number(marketData?.counts?.pool_snapshots || 0),
        market_authority_snapshots:Number(marketData?.counts?.authority_snapshots || 0),
        market_candle_outcomes:Number(marketData?.counts?.candle_outcome_samples || 0),
        market_candle_outcomes_labeled:Number(marketData?.counts?.candle_outcome_fully_labeled || 0),
        market_backfill_pending:Number(marketData?.counts?.backfill_pending || 0),
        market_backfill_completed:Number(marketData?.counts?.backfill_completed || 0)
      },
      event_types:eventTypes,
      last_signal_at:lastSignal,
      last_snapshot_at:lastSnapshot,
      wallet_activity_latest_at:walletEvents.rows[0]?.occurred_at || null,
      onchain_latest_trade_at:lastOnchainTrade,
      trench,
      historical_outcomes:historicalOutcomes,
      market_data:marketData,
      onchain_ingestion_runs:[{run_type:"trench_headless",status:Number(trench?.runs?.non_success_24h||0)>0?"partial":"succeeded",finished_at:trench?.runs?.latest_finished_at||null,error_count:Number(trench?.runs?.non_success_24h||0)}],
      onchain_program_cursors:trench?.ingestion?.programs || [],
      ingestion_sources:walletSourceStatus,
      recent_ingestion_runs:recentIngestionRuns,
      event_metrics:eventMetrics.rows,
      public_forecast_metrics:forecastMetrics.rows,
      wallet_activity_top_tokens:walletActivityTopTokens,
      wallet_cluster_evidence:trench?.coordination?.top_candidates || [],
      wallet_cluster_edges:[], // wallet identities remain server-side; only aggregate edge counts are exposed
      methodology:{event_study:"event-study-v1",horizons_hours:[24,72,168],minimum_sample_for_performance_metrics:30,price_path:"GeckoTerminal observed hourly USD OHLCV for DEX pool outcomes; separate alert event-study snapshots are daily or slower and are not intraday execution prices"}
    });
  } catch(error) {
    return json(res,503,{status:"unavailable",note:"Could not read the research ledger.",detail:String(error?.message||error).slice(0,180)});
  }
}
function decision(req,res){
 const b=req.body||{},age=Date.now()-Date.parse(b.generated_at||''),fresh=Number.isFinite(age)&&age>=0&&age<600000;
 const marketData=b.market_data||{},providers=Array.isArray(marketData.providers)?marketData.providers:[];
 const recentProviders=providers.filter(p=>p.status==='success'&&p.finished_at&&Date.now()-Date.parse(p.finished_at)<10*60*1000);
 const latest=Array.isArray(marketData.latest_quotes)?marketData.latest_quotes:[];
 const btc=latest.find(q=>q.instrument_key==='binance:spot:BTCUSDT'&&q.observation_type==='ticker');
 const marketKnown=!!(btc&&Number.isFinite(Number(btc.last_price))&&btc.last_price>0&&btc.received_at&&Date.now()-Date.parse(btc.received_at)<10*60*1000);
 const guardrails=[
  {name:'Evidence freshness',passed:fresh,detail:fresh?'Snapshot under 10 minutes old.':'Missing, stale or invalid snapshot.'},
  {name:'Market provider coverage',passed:recentProviders.length>=3,detail:recentProviders.length+' market-data provider run(s) succeeded within 10 minutes; unknown delay is not promoted to live.'},
  {name:'Exchange price freshness',passed:marketKnown,detail:marketKnown?'Recent Binance Spot BTC/USDT observation available; exchange quote delay remains explicitly unknown.':'No recent provider-attributed BTC exchange price.'},
  {name:'Volatility regime',passed:false,detail:'Realised-volatility and regime limits are not configured.'},
  {name:'Portfolio exposure / drawdown',passed:false,detail:'No verified portfolio ledger connected.'},
  {name:'Liquidity / slippage / gas',passed:false,detail:'Executable depth, DEX routing slippage and network congestion are not all verified.'},
  {name:'Signer / authorisation',passed:false,detail:'Wallet signer and transaction authorisation are not configured; live execution disabled.'}
 ];
 const reasons=[];
 if(!fresh)reasons.push('Evidence snapshot stale or invalid.');
 if(recentProviders.length<3)reasons.push('Insufficient successful market-provider coverage.');
 if(!marketKnown)reasons.push('No recent source-attributed exchange price for BTC/USDT.');
 reasons.push('Portfolio exposure, drawdown and full venue execution costs are not verified.','No order is created; live execution remains disabled.');
 const evidence_coverage=Math.max(0,Math.min(1,(recentProviders.length/Math.max(3,providers.length))*(marketKnown?1:0)*(fresh?1:0)));
 return json(res,200,{decision:'ABSTAIN',action:'NO ORDER · RESEARCH ONLY',evidence_coverage,reasons,guardrails,hard_stop_count:guardrails.filter(g=>!g.passed).length,method:'provider-provenance-guardrail-v2',executable:false});
}

const CRYPTOCOM_BASE="https://api.crypto.com/exchange/v1/public";
const CRYPTOCOM_ACTIONS=new Set(["instruments","tickers","book","trades","candlestick"]);
const CRYPTOCOM_TIMEFRAMES=new Set(["1m","5m","15m","30m","1h","2h","4h","12h","1D","7D","14D","1M"]);

const PROBABILITY_PROVIDER_RULES=[
 {host:"api.coinpaprika.com",methods:["GET"],paths:[/^\/v1\/tickers$/, /^\/v1\/tickers\/[a-z0-9-]+\/historical$/],cache:"s-maxage=300, stale-while-revalidate=900"},
 {host:"api.alternative.me",methods:["GET"],paths:[/^\/fng\/$/],cache:"s-maxage=3600, stale-while-revalidate=7200"},
 {host:"api.blockchain.info",methods:["GET"],paths:[/^\/charts\/market-price$/],cache:"s-maxage=86400, stale-while-revalidate=172800"},
 {host:"api.binance.com",methods:["GET"],paths:[/^\/api\/v3\/klines$/, /^\/api\/v3\/exchangeInfo$/],cache:"s-maxage=60, stale-while-revalidate=180"},
 {host:"api.exchange.coinbase.com",methods:["GET"],paths:[/^\/products\/BTC-USD\/candles$/],cache:"s-maxage=3600, stale-while-revalidate=7200"},
 {host:"api.dexscreener.com",methods:["GET"],paths:[/^\/latest\/dex\/search$/, /^\/token-pairs\/v1\/[a-z0-9-]+\/[A-Za-z0-9]+$/],cache:"s-maxage=30, stale-while-revalidate=60"},
 {host:"api.geckoterminal.com",methods:["GET"],paths:[/^\/api\/v2\/networks\/[a-z0-9-]+\/pools\/[A-Za-z0-9]+\/ohlcv\/day$/],cache:"s-maxage=1800, stale-while-revalidate=3600"},
 {host:"www.bitstamp.net",methods:["GET"],paths:[/^\/api\/v2\/ohlc\/btcusd\/$/],cache:"s-maxage=3600, stale-while-revalidate=7200"},
 {host:"api.mainnet-beta.solana.com",methods:["POST"],paths:[/^\/$/],cache:"no-store"}
];
async function probabilityProxy(req,res){
 if(!["GET","POST"].includes(req.method))return json(res,405,{error:"Method not allowed"});
 const raw=String(req.query?.url||"");
 if(!raw||raw.length>2048)return json(res,400,{error:"A provider URL is required."});
 let target;try{target=new URL(raw);}catch{return json(res,400,{error:"Invalid provider URL."});}
 if(target.protocol!=="https:"||target.username||target.password||target.port)return json(res,400,{error:"Only standard HTTPS provider URLs are permitted."});
 const rule=PROBABILITY_PROVIDER_RULES.find(x=>x.host===target.hostname&&x.methods.includes(req.method)&&x.paths.some(p=>p.test(target.pathname)));
 if(!rule)return json(res,403,{error:"Provider host, path or method is not allow-listed."});
 if(req.method==="POST"&&(target.hostname!=="api.mainnet-beta.solana.com"||!["getTokenAccountsByOwner","getAccountInfo","getTokenSupply","getTokenLargestAccounts","getMultipleAccounts"].includes(req.body?.method)))return json(res,403,{error:"Only public Solana token-account and mint metadata reads are permitted."});
 try{
  const headers={accept:"application/json"};if(req.method==="POST")headers["content-type"]="application/json";
  const response=await fetch(target.toString(),{method:req.method,headers,body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,signal:AbortSignal.timeout(15000)});
  const rawBody=await response.text();let data;try{data=JSON.parse(rawBody);}catch{return json(res,502,{error:"Provider returned a non-JSON response."});}
  if(!response.ok)return json(res,response.status,{error:"Provider request failed.",provider_status:response.status,provider:data});
  res.setHeader("Cache-Control",rule.cache);res.setHeader("X-Data-Source",target.hostname);
  return json(res,200,data);
 }catch(error){return json(res,503,{error:"Provider request unavailable.",detail:String(error?.message||error).slice(0,160)});}
}

async function cryptoComMarket(req,res){
 if(req.method!=="GET")return json(res,405,{error:"Method not allowed"});
 const action=String(req.query?.action||"tickers");
 if(!CRYPTOCOM_ACTIONS.has(action))return json(res,400,{error:"Unsupported Crypto.com market-data action."});
 const p=new URLSearchParams(),symbolOk=v=>typeof v==="string"&&/^[A-Z0-9_:.\-]{2,40}$/.test(v);
 if(["book","trades","candlestick"].includes(action)){
  const s=String(req.query?.instrument_name||"");if(!symbolOk(s))return json(res,400,{error:"Valid instrument_name required."});p.set("instrument_name",s);
 }
 if(action==="book"){const d=String(req.query?.depth||"10");if(!["5","10","20","50"].includes(d))return json(res,400,{error:"Depth must be 5, 10, 20 or 50."});p.set("depth",d);}
 if(action==="trades")p.set("count",String(Math.min(150,Math.max(1,Number(req.query?.count)||50))));
 if(action==="candlestick"){const tf=String(req.query?.timeframe||"1h");if(!CRYPTOCOM_TIMEFRAMES.has(tf))return json(res,400,{error:"Unsupported timeframe."});p.set("timeframe",tf);p.set("count",String(Math.min(500,Math.max(1,Number(req.query?.count)||200))));for(const key of ["start_ts","end_ts"]){if(req.query?.[key]!==undefined){const n=Number(req.query[key]);if(!Number.isSafeInteger(n)||n<=0)return json(res,400,{error:"Invalid "+key+" timestamp."});p.set(key,String(n));}}}
 if(action==="tickers"&&req.query?.instrument_name){const a=String(req.query.instrument_name).split(",").slice(0,100);if(!a.every(symbolOk))return json(res,400,{error:"Invalid instrument list."});p.set("instrument_name",a.join(","));}
 const url=CRYPTOCOM_BASE+"/get-"+action+(p.size?"?"+p.toString():"");
 try{
  const response=await fetch(url,{headers:{accept:"application/json"},signal:AbortSignal.timeout(12000)}),body=await response.json();
  if(!response.ok||String(body?.code)!=="0")return json(res,response.status===429?429:502,{error:body?.message||"Crypto.com market-data request failed.",provider_code:body?.code??null});
  res.setHeader("Cache-Control",action==="instruments"?"s-maxage=900, stale-while-revalidate=1800":"s-maxage=3, stale-while-revalidate=5");
  return json(res,200,{provider:"Crypto.com Exchange",endpoint:"public/get-"+action,source_url:url,retrieved_at:new Date().toISOString(),delay_status:"exchange_timestamped",data:body?.result?.data??body?.result??[]});
 }catch(e){return json(res,503,{error:"Crypto.com market data unavailable.",detail:String(e?.message||e).slice(0,180)});}
}

export default async function handler(req,res){if(req.query?.market==='probability')return probabilityProxy(req,res);if(req.method==='GET'&&req.query?.market==='crypto-com')return cryptoComMarket(req,res);if(req.method==='GET'&&req.query?.view==='research')return researchSummary(res);if(req.method==='GET')return feeds(res);if(req.method==='POST')return decision(req,res);return json(res,405,{error:'Method not allowed'});}