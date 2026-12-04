const DAY = 86400000;
const HORIZONS = [24,72,168];
const VERSION = "event-study-v1";
const num = value => value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
const pct = (a,b) => a != null && b != null && a > 0 ? (b/a-1)*100 : null;

export async function runResearchEvaluation(db) {
  const write = async (path, rows, conflict) => {
    if (!rows.length) return 0;
    const response=await db(path+"?on_conflict="+conflict,{method:"POST",headers:{prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify(rows)});
    const body=await response.json().catch(()=>null);
    if(!response.ok)throw new Error("Research write failed for "+path+": HTTP "+response.status+" "+JSON.stringify(body).slice(0,160));
    return Array.isArray(body)?body.length:0;
  };
  const now=new Date(), windowEnd=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate(),now.getUTCHours())), since30=new Date(windowEnd.getTime()-30*DAY).toISOString();
  const walletResponse=await db("mc_wallet_activity?select=chain,mint,wallet_address,funder_wallet,side,occurred_at,amount_usd,amount_native,payload&occurred_at=gte."+encodeURIComponent(since30)+"&order=occurred_at.desc&limit=3000");
  if(!walletResponse.ok)throw new Error("Could not read wallet activity: HTTP "+walletResponse.status);
  const walletEvents=await walletResponse.json(), walletGroups=new Map();
  for(const event of walletEvents){const key=event.chain+"|"+event.mint;if(!walletGroups.has(key))walletGroups.set(key,[]);walletGroups.get(key).push(event);}
  const metricRows=[],edgeRows=[];
  for(const [key,events] of walletGroups){
    const [chain,mint]=key.split("|"), buyers=new Set(events.filter(e=>e.side==="buy").map(e=>e.wallet_address));
    const wallets=[...buyers], parent=new Map(wallets.map(w=>[w,w]));
    const find=w=>{let p=parent.get(w);while(p!==parent.get(p))p=parent.get(p);let x=w;while(parent.get(x)!==p){const n=parent.get(x);parent.set(x,p);x=n;}return p;};
    const union=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent.set(ra,rb);};
    const funders=new Map();
    for(const e of events)if(e.side==="buy"&&e.funder_wallet&&e.wallet_address!==e.funder_wallet){if(!funders.has(e.funder_wallet))funders.set(e.funder_wallet,new Set());funders.get(e.funder_wallet).add(e.wallet_address);}
    let clusterCount=0;
    for(const [funder,membersSet] of funders){
      const members=[...membersSet].slice(0,30);if(members.length<2)continue;clusterCount++;
      for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++){
        const a=members[i]<members[j]?members[i]:members[j],b=members[i]<members[j]?members[j]:members[i];union(a,b);
        if(edgeRows.length<500){const linked=events.filter(e=>e.side==="buy"&&membersSet.has(e.wallet_address));edgeRows.push({chain,mint,wallet_a:a,wallet_b:b,link_type:"shared_funder",confidence:"low",evidence:{shared_funder:funder,interpretation:"Common funding source can be an exchange or service; not proof of common control."},first_observed_at:linked.reduce((m,e)=>e.occurred_at<m?e.occurred_at:m,linked[0].occurred_at),last_observed_at:linked.reduce((m,e)=>e.occurred_at>m?e.occurred_at:m,linked[0].occurred_at)});}
      }
    }
    const buyerComponents=new Set([...buyers].map(find)),buyAmounts=new Map(),buyRows=events.filter(e=>e.side==="buy");
    const usdComplete=buyRows.length>0&&buyRows.every(e=>num(e.amount_usd)>0);
    const solComplete=buyRows.length>0&&buyRows.every(e=>e.payload?.quote_mint==="So11111111111111111111111111111111111111112"&&num(e.amount_native)>0);
    const amountBasis=usdComplete?"USD":solComplete?"SOL":null;
    if(amountBasis)for(const e of buyRows){const amount=amountBasis==="USD"?num(e.amount_usd):num(e.amount_native);buyAmounts.set(e.wallet_address,(buyAmounts.get(e.wallet_address)||0)+amount);}
    const totalBuy=[...buyAmounts.values()].reduce((s,v)=>s+v,0),topShare=totalBuy>0?Math.max(...buyAmounts.values())/totalBuy:null;
    metricRows.push({chain,mint,window_start:since30,window_end:windowEnd.toISOString(),buy_event_count:buyRows.length,sell_event_count:events.filter(e=>e.side==="sell").length,unique_buyer_wallets:buyers.size,cluster_adjusted_buyer_estimate:buyerComponents.size,linked_wallet_clusters:clusterCount,top_wallet_buy_share:topShare,evidence:{wallet_activity_events:events.length,explicit_wallet_addresses_only:true,cluster_rule:"shared explicit funder address",cluster_confidence:"low",top_wallet_buy_share_basis:amountBasis,note:"Estimated independent wallet components; not verified unique people. Common exchange funding may create false links. Buy-size share is withheld unless every buy has a comparable verified USD or SOL amount."}});
  }
  const walletMetricsWritten=await write("mc_wallet_token_metrics",metricRows,"chain,mint,window_start,window_end");
  const clusterEdgesWritten=await write("mc_wallet_cluster_edges",edgeRows,"chain,mint,wallet_a,wallet_b,link_type");

  const signalSince=new Date(now.getTime()-9*DAY).toISOString();
  const signalResponse=await db("mc_research_signals?select=id,chain,mint,event_type,received_at,occurred_at&mint=not.is.null&received_at=gte."+encodeURIComponent(signalSince)+"&order=received_at.desc&limit=200");
  if(!signalResponse.ok)throw new Error("Could not read alert signals: HTTP "+signalResponse.status);
  const signals=await signalResponse.json(),mints=[...new Set(signals.map(s=>s.mint).filter(Boolean))].slice(0,100);
  let snapshots=[];
  if(mints.length){
    const filter="in.("+mints.map(m=>"\""+String(m).replace(/"/g,"")+"\"").join(",")+")";
    const snapResponse=await db("mc_token_market_snapshots?select=chain,mint,observed_at,price_usd,liquidity_usd,volume_24h_usd&mint="+encodeURIComponent(filter)+"&order=observed_at.asc&limit=10000");
    if(!snapResponse.ok)throw new Error("Could not read market snapshots: HTTP "+snapResponse.status);
    snapshots=await snapResponse.json();
  }
  const byToken=new Map();
  for(const snap of snapshots){const key=snap.chain+"|"+snap.mint;if(!byToken.has(key))byToken.set(key,[]);byToken.get(key).push(snap);}
  const studyRows=[];
  for(const signal of signals){
    const eventAt=new Date(signal.received_at||signal.occurred_at);if(Number.isNaN(eventAt.getTime()))continue;
    const series=byToken.get(signal.chain+"|"+signal.mint)||[];
    for(const horizon of HORIZONS){
      const target=new Date(eventAt.getTime()+horizon*3600000);
      if(now<new Date(target.getTime()+36*3600000))continue;
      const start=series.find(s=>new Date(s.observed_at)>=eventAt&&num(s.price_usd)>0);
      const end=series.find(s=>new Date(s.observed_at)>=target&&new Date(s.observed_at)<=new Date(target.getTime()+36*3600000)&&num(s.price_usd)>0);
      let status="insufficient_data",startPrice=start?num(start.price_usd):null,endPrice=end?num(end.price_usd):null,path=[];
      if(start&&end&&new Date(end.observed_at)>new Date(start.observed_at)){path=series.filter(s=>new Date(s.observed_at)>=new Date(start.observed_at)&&new Date(s.observed_at)<=new Date(end.observed_at)&&num(s.price_usd)>0);status=path.length>=2?"resolved":"insufficient_data";}
      const returns=path.map(s=>pct(startPrice,num(s.price_usd))).filter(v=>v!=null),startL=start?num(start.liquidity_usd):null,endL=end?num(end.liquidity_usd):null;
      studyRows.push({signal_id:signal.id,chain:signal.chain,mint:signal.mint,event_type:signal.event_type,horizon_hours:horizon,event_at:eventAt.toISOString(),start_price_usd:startPrice,end_price_usd:endPrice,return_pct:status==="resolved"?pct(startPrice,endPrice):null,max_favourable_pct:status==="resolved"&&returns.length?Math.max(...returns):null,max_adverse_pct:status==="resolved"&&returns.length?Math.min(...returns):null,start_liquidity_usd:startL,end_liquidity_usd:endL,liquidity_change_pct:status==="resolved"?pct(startL,endL):null,observation_count:path.length,status,methodology_version:VERSION,evidence:{sampling:"daily or less frequent public DexScreener snapshots",target_at:target.toISOString(),endpoint_tolerance_hours:36,price_path_is_coarse:true,signal_clock:"received_at to avoid backdating a discovery observation"}});
    }
  }
  const studiesWritten=await write("mc_event_study_results",studyRows,"signal_id,horizon_hours,methodology_version");
  const resolvedResponse=await db("mc_event_study_results?select=event_type,horizon_hours,return_pct,max_favourable_pct,max_adverse_pct,liquidity_change_pct&status=eq.resolved&methodology_version=eq."+VERSION+"&limit=10000");
  if(!resolvedResponse.ok)throw new Error("Could not read resolved event studies: HTTP "+resolvedResponse.status);
  const resolvedStudies=await resolvedResponse.json(),pooled=new Map(),grouped=new Map();
  for(const row of resolvedStudies){const h=Number(row.horizon_hours);if(!pooled.has(h))pooled.set(h,[]);if(num(row.return_pct)!=null)pooled.get(h).push(num(row.return_pct));const key=row.event_type+"|"+h;if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(row);}
  const median=values=>{const a=[...values].sort((x,y)=>x-y);if(!a.length)return null;const m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;};
  const performanceRows=[];
  for(const [key,rows] of grouped){
    const [event_type,horizonText]=key.split("|"),horizon_hours=Number(horizonText),returns=rows.map(r=>num(r.return_pct)).filter(v=>v!=null),favourable=rows.map(r=>num(r.max_favourable_pct)).filter(v=>v!=null),adverse=rows.map(r=>num(r.max_adverse_pct)).filter(v=>v!=null),liquidity=rows.map(r=>num(r.liquidity_change_pct)).filter(v=>v!=null),baseline=pooled.get(horizon_hours)||[],baselineRate=baseline.length?baseline.filter(v=>v>0).length/baseline.length:null,positiveRate=returns.length?returns.filter(v=>v>0).length/returns.length:null,enough=returns.length>=30;
    performanceRows.push({event_type,horizon_hours,sample_count:returns.length,positive_return_rate:enough?positiveRate:null,mean_return_pct:enough?returns.reduce((s,v)=>s+v,0)/returns.length:null,median_return_pct:enough?median(returns):null,mean_max_favourable_pct:enough&&favourable.length?favourable.reduce((s,v)=>s+v,0)/favourable.length:null,mean_max_adverse_pct:enough&&adverse.length?adverse.reduce((s,v)=>s+v,0)/adverse.length:null,mean_liquidity_change_pct:enough&&liquidity.length?liquidity.reduce((s,v)=>s+v,0)/liquidity.length:null,pooled_alert_baseline_positive_rate:enough?baselineRate:null,lift_vs_pooled_alert_baseline:enough&&baselineRate!=null?positiveRate-baselineRate:null,status:enough?"measured":"insufficient_sample",methodology_version:VERSION});
  }
  const performanceGroupsWritten=await write("mc_event_study_metrics",performanceRows,"event_type,horizon_hours,methodology_version");
  return {wallet_activity_events:walletEvents.length,wallet_tokens_analysed:walletGroups.size,wallet_metrics_written:walletMetricsWritten,low_confidence_cluster_edges_written:clusterEdgesWritten,alert_signals_considered:signals.length,market_snapshots_read:snapshots.length,event_study_rows_written:studiesWritten,event_performance_groups_written:performanceGroupsWritten,event_study_horizons_hours:HORIZONS,excluded_intraday_horizons:[1,6],minimum_performance_sample:30};
}
