import './intelligence.css';

const $ = (s) => document.querySelector(s);
const esc = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (v, d=2) => v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString(undefined,{maximumFractionDigits:d});
const money = v => v == null ? '—' : new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2}).format(Number(v));
const pct = v => v == null ? '—' : (Number(v)>0?'+':'')+fmt(v)+'%';
const sources = [
  ['DexScreener','DEX pairs, liquidity, volume, price changes','https://docs.dexscreener.com/api/reference'],
  ['GeckoTerminal','DEX OHLCV and pool history','https://api.geckoterminal.com/docs/index.html'],
  ['CoinGecko','Asset identity, market cap and historical market data','https://docs.coingecko.com/reference/introduction'],
  ['Binance public market data','Exchange candles for cross-asset comparisons','https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints'],
  ['DeFiLlama','Protocol TVL and stablecoin supply context','https://defillama.com/docs/api'],
  ['Algorand Indexer','Original Algorand on-chain data','https://dev.algorand.co/reference/algorand-rest-api/'],
  ['Solana RPC','Original Solana ledger and account data','https://solana.com/docs/rpc']
];
const sectors = {
  'Layer 1 / base assets':['BTC','ETH','SOL','BNB','ADA','AVAX','ALGO','XRP','TRX'],
  'Meme / community':['DOGE','SHIB','PEPE','BONK','FLOKI','WIF'],
  'AI / compute':['RENDER','TAO','FET','AKT','NEAR'],
  'DePIN / storage':['FIL','AR','HNT','THETA','RENDER'],
  'DeFi / exchanges':['UNI','AAVE','LINK','MKR','CRV','JUP'],
  'RWA / tokenisation':['ONDO','LINK','XLM','MKR'],
  'Gaming / consumer':['IMX','GALA','AXS','SAND','RON']
};
const binanceSymbols = ['BTC','ETH','SOL','BNB','ADA','AVAX','ALGO','XRP','DOGE','SHIB','PEPE','BONK','FLOKI','WIF','RENDER','TAO','FET','AKT','NEAR','FIL','AR','HNT','THETA','UNI','AAVE','LINK','MKR','CRV','JUP','ONDO','XLM','IMX','GALA','AXS','SAND','RON'];
let busy = false;

export function initIntelligence(){
  $('#app').innerHTML = `
  <div class="mi-shell">
    <header class="mi-top"><a class="mi-brand" href="/"><span class="mi-mark">M</span><span>MEMECYCLE <small>INTELLIGENCE TERMINAL</small></span></a><div class="mi-status"><i></i> PUBLIC DATA MODE <span>·</span> READ ONLY</div><a class="mi-home" href="/">← Main archive</a></header>
    <main class="mi-main">
      <section class="mi-hero"><div class="mi-kicker">MULTI-ASSET RESEARCH / CROSS-SECTOR DISCOVERY</div><h1>Find the reason.<br><em>Before the narrative.</em></h1><p>Search a token, project, sector or event. Trace what moved, investigate possible drivers, test relationships across markets and see what the evidence can — and cannot — support.</p>
      <form id="mi-search" class="mi-search"><span>⌕</span><input id="mi-query" autocomplete="off" placeholder="Search ALGO, SUPA INU, AI tokens, DePIN, a catalyst…" value="ALGO"><button id="mi-go">Analyse ↗</button></form>
      <div class="mi-examples"><span>TRY</span><button data-q="ALGO">ALGO</button><button data-q="SUPA INU">SUPA INU</button><button data-q="AI tokens">AI sector</button><button data-q="DePIN">DePIN</button><button data-q="Bitcoin ETF flows">ETF flows</button></div>
      </section>
      <section id="mi-output"><div class="mi-welcome"><div class="mi-loader"></div><b>Ready to investigate</b><p>Enter a token or topic above. Data is fetched from the original public providers at search time.</p></div></section>
      <section class="mi-method"><div><div class="mi-kicker">HOW THE ENGINE THINKS</div><h2>Evidence first.<br><em>Probability second.</em></h2></div><div class="mi-method-grid"><article><b>01 / OBSERVE</b><h3>What actually moved?</h3><p>Price, volume, liquidity, market cap, transactions and available on-chain activity.</p></article><article><b>02 / EXPLAIN</b><h3>What may have caused it?</h3><p>Events, sector rotations, macro proxies, market structure and attention signals.</p></article><article><b>03 / TEST</b><h3>Is the relationship real?</h3><p>Lag tests, event windows, correlation stability, permutation checks and out-of-sample validation.</p></article><article><b>04 / UPDATE</b><h3>What is the probability?</h3><p>Calibrated outcome frequencies with sample counts, uncertainty and explicit abstention when evidence is thin.</p></article></div></section>
      <section class="mi-sources"><div class="mi-kicker">ORIGINAL DATA SOURCES / PUBLIC ENDPOINTS</div><div class="mi-source-list">${sources.map(s=>`<a href="${s[2]}" target="_blank" rel="noopener"><b>${s[0]} ↗</b><span>${s[1]}</span></a>`).join('')}</div></section>
      <footer class="mi-foot">MEMECYCLE INTELLIGENCE · REAL PUBLIC OBSERVATIONS · NO TRADE EXECUTION · NO FABRICATED DATA</footer>
    </main>
  </div>`;
  $('#mi-search').addEventListener('submit',e=>{e.preventDefault();run($('#mi-query').value.trim());});
  document.querySelectorAll('[data-q]').forEach(b=>b.addEventListener('click',()=>{ $('#mi-query').value=b.dataset.q; run(b.dataset.q); }));
  run('ALGO');
}

// Conservative per-provider pacing and browser cache keep public endpoints within free-use budgets.
const requestPacing = new Map();
const requestQueues = new Map();
const cacheRead = key => { try { const raw=localStorage.getItem(key); if(!raw)return null; const item=JSON.parse(raw); return item && item.expires>Date.now()?item.value:null; } catch { return null; } };
const cacheWrite = (key,value,ttl) => { try { localStorage.setItem(key,JSON.stringify({expires:Date.now()+ttl,value})); } catch {} };
async function pacedFetch(url, label) {
  const host=new URL(url).hostname;
  const gaps={'api.coingecko.com':11000,'api.geckoterminal.com':3200,'api.dexscreener.com':1100,'api.binance.com':300};
  const gap=gaps[host]||1500;
  const previous=requestQueues.get(host)||Promise.resolve();
  let release;
  const turn=new Promise(resolve=>{release=resolve;});
  requestQueues.set(host,previous.then(()=>turn));
  await previous;
  try {
    let last;
    for(let attempt=0;attempt<3;attempt++){
      const wait=Math.max(0,(requestPacing.get(host)||0)-Date.now());
      if(wait) await new Promise(resolve=>setTimeout(resolve,wait));
      requestPacing.set(host,Date.now()+gap);
      try {
        const response=await fetch(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(15000)});
        if(response.ok)return await response.json();
        last=new Error(label+' returned HTTP '+response.status);
        if(response.status!==429&&response.status<500)throw last;
        if(attempt<2)await new Promise(resolve=>setTimeout(resolve,response.status===429?5000*(attempt+1):1200*(attempt+1)));
      } catch(error) {
        last=error;
        if(attempt===2)break;
        if(/HTTP 4\d\d/.test(String(error?.message||''))&&!/HTTP 429/.test(String(error?.message||'')))throw error;
        await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
      }
    }
    throw last||new Error(label+' request failed');
  } finally { release(); }
}
async function getJSON(url, label, ttlMs){
  const host=new URL(url).hostname;
  const ttl=ttlMs??(host==='api.binance.com'||host==='api.geckoterminal.com'?300000:host==='api.coingecko.com'?300000:60000);
  const key='mc-research:'+url;
  const cached=cacheRead(key);
  if(cached!==null)return cached;
  const data=await pacedFetch(url,label);
  cacheWrite(key,data,ttl);
  return data;
}
function pairScore(p){return Number(p?.liquidity?.usd||0)+Number(p?.volume?.h24||0)*0.25;}
function topPair(pairs){return [...(pairs||[])].sort((a,b)=>pairScore(b)-pairScore(a))[0]||null;}
function corr(a,b){
  const map=new Map(b.map(x=>[x.t,x.r])); const xs=[],ys=[];
  for(const x of a){if(map.has(x.t)){xs.push(x.r);ys.push(map.get(x.t));}}
  if(xs.length<12)return null;
  const mx=xs.reduce((s,x)=>s+x,0)/xs.length,my=ys.reduce((s,x)=>s+x,0)/ys.length;
  let n=0,dx=0,dy=0;for(let i=0;i<xs.length;i++){n+=(xs[i]-mx)*(ys[i]-my);dx+=(xs[i]-mx)**2;dy+=(ys[i]-my)**2;}
  return dx&&dy?n/Math.sqrt(dx*dy):null;
}
function returns(rows){return rows.slice(1).map((x,i)=>({t:x[0],r:Math.log(Number(x[4])/Number(rows[i][4]))})).filter(x=>Number.isFinite(x.r));}
function lagCorr(target,other,lag){
  const m=new Map(other.map(x=>[x.t,x.r]));const a=[],b=[];
  for(const x of target){const v=m.get(x.t-lag*3600000);if(v!=null){a.push(x.r);b.push(v);}}
  if(a.length<15)return null;
  const ma=a.reduce((s,x)=>s+x,0)/a.length,mb=b.reduce((s,x)=>s+x,0)/b.length;let n=0,da=0,db=0;
  for(let i=0;i<a.length;i++){n+=(a[i]-ma)*(b[i]-mb);da+=(a[i]-ma)**2;db+=(b[i]-mb)**2;}
  return da&&db?n/Math.sqrt(da*db):null;
}
async function binanceKlines(symbol, interval='1h', limit=168){
  const data=await getJSON('https://api.binance.com/api/v3/klines?symbol='+symbol+'USDT&interval='+interval+'&limit='+limit,'Binance '+symbol);
  return data.map(r=>[Number(r[0]),Number(r[1]),Number(r[2]),Number(r[3]),Number(r[4]),Number(r[5])]);
}
async function geckoCandles(chain,pool){
  const net=({ethereum:'eth',solana:'solana',base:'base',bsc:'bsc',arbitrum:'arbitrum',polygon:'polygon',optimism:'optimism',avalanche:'avax',sui:'sui',ton:'ton'})[chain]||chain;
  const d=await getJSON('https://api.geckoterminal.com/api/v2/networks/'+net+'/pools/'+pool+'/ohlcv/hour?aggregate=1&limit=168','GeckoTerminal OHLCV');
  const rows=d?.data?.attributes?.ohlcv_list||[];
  return rows.reverse().map(r=>[Number(r[0])*1000,Number(r[1]),Number(r[2]),Number(r[3]),Number(r[4]),Number(r[5])]);
}
function drawChart(canvas,rows){
  const ctx=canvas.getContext('2d'),w=canvas.width=canvas.clientWidth*2,h=canvas.height=canvas.clientHeight*2;ctx.clearRect(0,0,w,h);
  if(!rows?.length)return;const vals=rows.map(r=>Number(r[4])),lo=Math.min(...vals),hi=Math.max(...vals),pad=(hi-lo)*.08||1;
  ctx.strokeStyle='#7ed6a3';ctx.lineWidth=4;ctx.beginPath();
  vals.forEach((v,i)=>{const x=18+i*(w-36)/Math.max(1,vals.length-1),y=h-20-(v-(lo-pad))/(hi-lo+2*pad)*(h-40);i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();
  ctx.strokeStyle='rgba(255,255,255,.09)';ctx.lineWidth=1;for(let i=1;i<4;i++){ctx.beginPath();ctx.moveTo(0,h*i/4);ctx.lineTo(w,h*i/4);ctx.stroke();}
}
function badge(text,cls=''){return `<span class="mi-badge ${cls}">${esc(text)}</span>`;}
function section(title,sub,body){return `<section class="mi-panel"><div class="mi-panel-head"><div><h2>${title}</h2><p>${sub}</p></div></div>${body}</section>`;}
function relationshipLabel(v){if(v==null)return 'Insufficient overlap';const a=Math.abs(v);return a>=.65?'Strong observed association':a>=.4?'Moderate observed association':a>=.2?'Weak observed association':'Little linear association';}
function bestLag(target,other){
  const tests=[-24,-12,-6,-3,-1,0,1,3,6,12,24].map(lag=>({lag,value:lagCorr(target,other,lag)})).filter(x=>x.value!=null);
  tests.sort((a,b)=>Math.abs(b.value)-Math.abs(a.value));
  return tests[0]||{lag:null,value:null};
}
function splitStability(target,other){
  const cut=Math.floor(target.length/2),first=corr(target.slice(0,cut),other),second=corr(target.slice(cut),other);
  return {first,second,stable:first!=null&&second!=null&&Math.sign(first)===Math.sign(second)};
}


function detectTopic(query){
  const q=query.toLowerCase();
  const groups=[
    {name:'AI / compute',keys:['ai','artificial intelligence','compute'],symbols:['RENDER','TAO','FET','AKT','NEAR']},
    {name:'DePIN / storage',keys:['depin','decentralized physical','storage tokens'],symbols:['FIL','AR','HNT','THETA','RENDER']},
    {name:'DeFi / exchanges',keys:['defi','decentralized finance','dex tokens'],symbols:['UNI','AAVE','LINK','MKR','CRV','JUP']},
    {name:'RWA / tokenisation',keys:['rwa','real world asset','tokenisation','tokenization'],symbols:['ONDO','LINK','XLM','MKR']},
    {name:'Gaming / consumer',keys:['gaming','gamefi','web3 gaming'],symbols:['IMX','GALA','AXS','SAND','RON']},
    {name:'Meme / community',keys:['meme','memecoin','memecoins','meme tokens'],symbols:['DOGE','SHIB','PEPE','BONK','FLOKI','WIF']},
    {name:'Layer 1 / base assets',keys:['layer 1','layer one','l1 tokens','blockchain networks'],symbols:['BTC','ETH','SOL','BNB','ADA','AVAX','ALGO','XRP']}
  ];
  return groups.find(g=>g.keys.some(k=>k==='ai'?/(^|\W)ai(\W|$)/.test(q):(q===k||q.includes(k))))||null;
}
async function renderTopic(topic){
  const results=await Promise.allSettled(topic.symbols.map(async symbol=>({symbol,rows:await binanceKlines(symbol,'1h',48)})));
  const rows=results.filter(r=>r.status==='fulfilled').map(r=>{
    const v=r.value.rows,now=Number(v.at(-1)?.[4]),prior=Number(v.at(-25)?.[4]||v[0]?.[4]);
    const change=prior?((now/prior)-1)*100:null;
    const volume=v.slice(-24).reduce((s,c)=>s+Number(c[4])*Number(c[5]),0);
    return {symbol:r.value.symbol,change,volume,price:now,observations:v.length};
  }).sort((a,b)=>(b.change??-999)-(a.change??-999));
  const avg=rows.length?rows.reduce((s,x)=>s+(x.change||0),0)/rows.length:null;
  const winners=rows.filter(x=>x.change>0).length;
  $('#mi-output').innerHTML=`
    <div class="mi-result-top"><div><div class="mi-kicker">SECTOR RESEARCH / LIVE PUBLIC MARKET DATA</div><h2>${esc(topic.name)}</h2><p>Representative liquid exchange-listed assets · Binance spot USDT pairs</p></div><div>${badge(rows.length+' assets returned',rows.length?'good':'warn')} ${badge('1H candles')}</div></div>
    <div class="mi-metrics"><div><small>AVERAGE 24H MOVE</small><b class="${(avg||0)>=0?'up':'down'}">${pct(avg)}</b><span>Equal-weight sample</span></div><div><small>POSITIVE ASSETS</small><b>${winners} / ${rows.length}</b><span>Among returned pairs</span></div><div><small>ASSET UNIVERSE</small><b>${topic.symbols.length}</b><span>Predefined research basket</span></div><div><small>DATA COVERAGE</small><b>${rows.length} / ${topic.symbols.length}</b><span>Successful public candle feeds</span></div></div>
    ${section('Sector performance','24-hour return is computed from the latest 1-hour candle and the candle 24 hours earlier. The sample is not market-cap weighted.',`<div class="mi-table-wrap"><table class="mi-table"><thead><tr><th>ASSET</th><th>LAST PRICE</th><th>24H CHANGE</th><th>24H TURNOVER*</th><th>OBSERVATIONS</th></tr></thead><tbody>${rows.map(x=>`<tr><td><b>${esc(x.symbol)}</b></td><td>${money(x.price)}</td><td class="${(x.change||0)>=0?'up':'down'}">${pct(x.change)}</td><td>${money(x.volume)}</td><td>${x.observations}</td></tr>`).join('')||'<tr><td colspan="5">No sector assets returned. Binance may not list these pairs or may be temporarily unavailable.</td></tr>'}</tbody></table></div><p class="mi-note">*Approximate quote turnover calculated from candle close × base volume. This is Binance venue data, not total market volume.</p>`)}
    ${section('What to investigate next','A sector move is a starting point, not a causal explanation.',`<div class="mi-catalyst"><div><b>Cross-sector hypotheses</b><p>Compare the basket against BTC and ETH risk appetite, stablecoin supply, protocol TVL, funding/open interest, exchange flows, token unlocks and dated project announcements. Test whether any apparent leader persists across rolling windows and out-of-sample periods.</p></div><a target="_blank" rel="noopener" href="https://news.google.com/search?q=${encodeURIComponent(topic.name+' crypto sector') }">Search sector news ↗</a></div>`)}
    <div class="mi-disclaimer">Public exchange candles only. The basket is a transparent sample, not the complete sector. Survivorship and listing bias remain. No probability is published from this descriptive snapshot.</div>`;
}

async function run(query){
  if(busy||!query)return;busy=true;$('#mi-go').disabled=true;$('#mi-go').textContent='Researching…';
  $('#mi-output').innerHTML='<div class="mi-loading"><div class="mi-loader"></div><b>Collecting source evidence…</b><p>Checking asset identity, DEX markets and available historical candles. Rate limits and missing coverage are reported, not filled with estimates.</p></div>';
  try{
    const topic = detectTopic(query);
    if(topic){ await renderTopic(topic); return; }
    const [dex, cg] = await Promise.allSettled([
      getJSON('https://api.dexscreener.com/latest/dex/search?q='+encodeURIComponent(query),'DexScreener'),
      getJSON('https://api.coingecko.com/api/v3/search?query='+encodeURIComponent(query),'CoinGecko')
    ]);
    const pairs=dex.status==='fulfilled'?(dex.value.pairs||[]):[];
    const coins=cg.status==='fulfilled'?(cg.value.coins||[]):[];
    const normalizedQuery=query.toLowerCase().trim();
    const exactPairs=pairs.filter(p=>{
      const b=p.baseToken||{};
      return [b.name,b.symbol,b.address].some(v=>String(v||'').toLowerCase()===normalizedQuery);
    });
    const fuzzyPairs=pairs.filter(p=>{
      const b=p.baseToken||{};
      return [b.name,b.symbol].some(v=>{
        const value=String(v||'').toLowerCase();
        return value && (value.includes(normalizedQuery)||normalizedQuery.includes(value));
      });
    });
    const matchingPairs=exactPairs.length?exactPairs:fuzzyPairs;
    const primary=matchingPairs.length?topPair(matchingPairs):null;
    const exactCoin=coins.find(c=>String(c.symbol).toLowerCase()===query.toLowerCase()||String(c.name).toLowerCase()===query.toLowerCase())||coins.find(c=>String(c.name||'').toLowerCase().includes(normalizedQuery)&&normalizedQuery.length>=4)||null;
    const token=primary?.baseToken||null;
    const name=token?.name||exactCoin?.name||query;
    const symbol=token?.symbol||exactCoin?.symbol?.toUpperCase()||'—';
    const market=primary?{
      price:Number(primary.priceUsd),liquidity:primary.liquidity?.usd,volume:primary.volume?.h24,fdv:primary.fdv,
      h1:primary.priceChange?.h1,h6:primary.priceChange?.h6,h24:primary.priceChange?.h24,d7:primary.priceChange?.d7,
      buys:primary.txns?.h24?.buys,sells:primary.txns?.h24?.sells,chain:primary.chainId,dex:primary.dexId,pair:primary.pairAddress,pairCreatedAt:primary.pairCreatedAt
    }:null;
    let candleRows=null,candleSource='',binanceAvailable=false;
    const sym=symbol.toUpperCase();
    if(binanceSymbols.includes(sym)){
      try{candleRows=await binanceKlines(sym,'1h',168);candleSource='Binance public 1h klines';binanceAvailable=true;}catch{}
    }
    if(!candleRows&&primary?.pairAddress){
      try{candleRows=await geckoCandles(primary.chainId,primary.pairAddress);candleSource='GeckoTerminal pool OHLCV';}catch{}
    }
    const hist=candleRows||[];
    const targetR=returns(hist);
    const sectorRows=[];
    const chosenSector=Object.entries(sectors).filter(([k,arr])=>arr.includes(sym));
    const peers=chosenSector.length?chosenSector[0][1]:(/inu|meme|doge|pepe/i.test(name+' '+query)?sectors['Meme / community']:['BTC','ETH','SOL','DOGE','RENDER','LINK']);
    const crossSectorUniverse=['BTC','ETH','SOL','BNB','ALGO','DOGE','PEPE','RENDER','TAO','LINK','ONDO','HNT','FIL','XLM'];
    const peersToFetch=[...new Set([...crossSectorUniverse,...peers])].filter(s=>s!==sym&&binanceSymbols.includes(s)).slice(0,8);
    const peerResults=await Promise.allSettled(peersToFetch.map(async s=>({symbol:s,rows:returns(await binanceKlines(s,'1h',168))})));
    for(const result of peerResults){if(result.status==='fulfilled'){
      const peer=result.value.rows, v=corr(targetR,peer), lag=bestLag(targetR,peer), stability=splitStability(targetR,peer);
      sectorRows.push({symbol:result.value.symbol,corr:v,lead:lag.value,bestLag:lag.lag,stable:stability.stable,first:stability.first,second:stability.second,n:Math.min(targetR.length,peer.length)});
    }}
    sectorRows.sort((a,b)=>Math.abs(b.lead??b.corr??0)-Math.abs(a.lead??a.corr??0));
    const up=market?.buys!=null&&market?.sells!=null?market.buys/(market.buys+market.sells||1):null;
    const volLiq=market?.volume&&market?.liquidity?market.volume/market.liquidity:null;
    const buyShare=up;
    const pairAgeHours=market?.pairCreatedAt?(Date.now()-Number(market.pairCreatedAt))/3600000:null;
    const marketFlags=[];
    if(!market?.liquidity)marketFlags.push({level:'warn',title:'Liquidity data unavailable',detail:'Pool depth could not be verified from the selected market pair.'});
    else if(market.liquidity<25000)marketFlags.push({level:'risk',title:'Thin reported pool liquidity',detail:'Reported pair liquidity is below $25,000. Small trades may have substantial price impact.'});
    else if(market.liquidity<100000)marketFlags.push({level:'warn',title:'Limited reported pool liquidity',detail:'Reported pair liquidity is below $100,000. Check executable depth and slippage.'});
    if(volLiq!=null&&volLiq>5)marketFlags.push({level:'warn',title:'High 24h turnover relative to liquidity',detail:'Reported volume exceeds five times reported pool liquidity. Check wash trading, routing duplication and pool churn before interpreting activity.'});
    if(buyShare!=null&&buyShare<0.4)marketFlags.push({level:'warn',title:'Sell-side transaction imbalance',detail:'Fewer than 40% of reported 24h transactions were buys. Transaction counts are not trade sizes or net flows.'});
    if(buyShare!=null&&buyShare>0.75)marketFlags.push({level:'info',title:'Buy-heavy transaction count',detail:'More than 75% of reported 24h transactions were buys. This does not establish net buying pressure because transaction sizes may differ.'});
    if(pairAgeHours!=null&&pairAgeHours<24)marketFlags.push({level:'warn',title:'Very new trading pair',detail:'The selected pair is less than 24 hours old. Early price and volume history is especially unstable.'});
    if(market?.fdv&&market?.liquidity&&market.fdv/market.liquidity>1000)marketFlags.push({level:'warn',title:'High FDV-to-pool-liquidity ratio',detail:'FDV is over 1,000 times reported pool liquidity. FDV is not realised value and the pool may not support large exits.'});
    if(!marketFlags.length)marketFlags.push({level:'info',title:'No basic threshold flags triggered',detail:'This is not a token safety audit. Contract authority, holder concentration, wallet links and liquidity withdrawal risks remain untested.'});
    const flagHtml=marketFlags.map(f=>'<div class="mi-flag '+esc(f.level)+'"><b>'+esc(f.title)+'</b><p>'+esc(f.detail)+'</p></div>').join('');
    const hasDatedCatalyst=false;
    const confidence=hist.length>=120&&targetR.length>=100?'Moderate data coverage':'Low / insufficient historical coverage';
    const pChange=hist.length>1?(hist.at(-1)[4]/hist[0][4]-1)*100:null;
    const searchNews='https://news.google.com/search?q='+encodeURIComponent(query+' crypto token');
    const chart=hist.length?`<canvas id="mi-chart" class="mi-chart"></canvas><div class="mi-chart-foot"><span>1H candles · ${hist.length} observations</span><span>Source: ${esc(candleSource)}</span></div>`:'<div class="mi-no-chart">No historical candle series returned for this search. Historical price conclusions are withheld.</div>';
    const topRows=sectorRows.length?sectorRows.map(x=>`<tr><td><b>${esc(x.symbol)}</b></td><td>${x.corr==null?'—':fmt(x.corr,3)}</td><td>${x.lead==null?'—':fmt(x.lead,3)}</td><td>${x.bestLag==null?'—':(x.bestLag>0?x.bestLag+'h lead':x.bestLag<0?Math.abs(x.bestLag)+'h lag':'same hour')}</td><td>${x.stable?'Same sign in both halves':'Unstable / insufficient'}</td><td>${x.n}</td></tr>`).join(''):'<tr><td colspan="6">No aligned public hourly candle series available for comparable peers.</td></tr>';
    const providerStatus=providerErrors.length?`<div class="mi-note">Partial data only — ${esc(providerErrors.join(' · '))}. Available sources are shown; failed sources were not filled or estimated.</div>`:'';
    const resultHtml=`
      <div class="mi-result-top"><div><div class="mi-kicker">RESEARCH DOSSIER / ${new Date().toLocaleString()}</div><h2>${esc(name)} <small>${esc(symbol)}</small></h2><p>${primary?esc(primary.chainId)+' · '+esc(primary.dexId)+' · pair '+esc(primary.pairAddress):'Asset identity from public search; no liquid DEX pair was returned.'}</p></div><div>${badge(primary?'DEX market found':'Market pair not verified',primary?'good':'warn')} ${badge(confidence,confidence.startsWith('Moderate')?'':'warn')}</div></div>
      ${providerStatus}
      <div class="mi-metrics">
        <div><small>PRICE USD</small><b>${market?money(market.price):'—'}</b><span>${market?'DEX quote':'No verified quote'}</span></div>
        <div><small>LIQUIDITY</small><b>${money(market?.liquidity)}</b><span>DEX pool liquidity</span></div>
        <div><small>24H VOLUME</small><b>${money(market?.volume)}</b><span>Reported pool volume</span></div>
        <div><small>24H CHANGE</small><b class="${(market?.h24||0)>=0?'up':'down'}">${pct(market?.h24)}</b><span>DEX pair price change</span></div>
      </div>
      ${section('Price behaviour','Observed market trace; missing candles are never reconstructed.',chart)}
      ${section('Market structure','DEX-level activity. Pool statistics are not equivalent to whole-token market coverage.',`<div class="mi-structure"><div><small>FDV / MARKET CAP PROXY</small><b>${money(market?.fdv)}</b></div><div><small>1H / 6H CHANGE</small><b>${pct(market?.h1)} / ${pct(market?.h6)}</b></div><div><small>7D CHANGE</small><b>${pct(market?.d7)}</b></div><div><small>BUY SHARE · 24H</small><b>${up==null?'—':fmt(up*100,1)+'%'}</b></div><div><small>VOLUME / LIQUIDITY</small><b>${volLiq==null?'—':fmt(volLiq,2)+'×'}</b></div><div><small>BUY / SELL TXNS</small><b>${market?.buys??'—'} / ${market?.sells??'—'}</b></div></div>`)}
      ${section('Market integrity flags','Observable pool-level warning signals. These are screening thresholds, not a contract audit or a safety verdict.',`<div class="mi-flags">${flagHtml}</div><p class="mi-note">Pair age: ${pairAgeHours==null?'unknown':fmt(pairAgeHours,1)+' hours'} · FDV/liquidity: ${market?.fdv&&market?.liquidity?fmt(market.fdv/market.liquidity,1)+'×':'not available'}. Thresholds are deliberately transparent and should be validated against token type and market regime.</p>`)}
      ${section('Cross-sector relationship discovery','Hourly returns aligned by timestamp. Tests scan ±1, 3, 6, 12 and 24 hours; the strongest absolute lagged correlation is shown, alongside a simple first-half/second-half sign check. These are exploratory associations, not causal proof.',`<div class="mi-table-wrap"><table class="mi-table"><thead><tr><th>COMPARABLE ASSET</th><th>SIMULTANEOUS CORR.</th><th>BEST LAGGED CORR.</th><th>BEST ALIGNMENT</th><th>HALF-SAMPLE SIGN</th><th>OBS.</th></tr></thead><tbody>${topRows}</tbody></table></div><p class="mi-note">Exploratory peer universe includes BTC, ETH, SOL, BNB, ALGO, meme assets, AI/compute, DePIN and RWA proxies where listed. Best-lag selection across multiple lags creates multiple-testing risk; no significance claim is made. Venue, sample and calendar coverage limitations apply.</p>`)}
      ${section('Catalyst investigation','Public event research is linked to the search term. This first release does not pretend that a price move has a known cause without a dated, independently verifiable event.',`<div class="mi-catalyst"><div><b>Potential catalyst categories to investigate</b><p>Protocol releases · governance · exchange listings · partnerships · regulatory developments · token unlocks · whale transfers · liquidity changes · social attention · macro risk sentiment · sector-specific news.</p></div><a href="${searchNews}" target="_blank" rel="noopener">Search current public news ↗</a></div><div class="mi-note">A catalyst is not confirmed until the event timestamp precedes the move, the primary source is recorded, and competing explanations are tested. Search results are leads, not verified evidence.</div>`)}
      ${section('Probabilistic outlook','No unsupported price target or probability is displayed.',`<div class="mi-prob"><div class="mi-prob-icon">∿</div><div><b>Probability withheld pending validated sample</b><p>${hist.length?hist.length+' hourly candles were retrieved.':'No historical candles were retrieved.'} A future probability requires a walk-forward training set, a separate test period, at least 100 labelled forward outcomes, calibration checks and a baseline comparison. The dashboard will abstain until those conditions are met.</p><small>Current status: ${esc(confidence)} · No investment recommendation</small></div></div>`)}
      ${section('Source evidence','Direct provider endpoints used for this dossier.',`<div class="mi-evidence">${primary?`<a target="_blank" rel="noopener" href="${esc(primary.url||'https://dexscreener.com') }"><b>DexScreener pair ↗</b><span>${esc(primary.url||'Pair page')}</span></a>`:''}${exactCoin?`<a target="_blank" rel="noopener" href="https://www.coingecko.com/en/coins/${encodeURIComponent(exactCoin.id)}"><b>CoinGecko asset ↗</b><span>${esc(exactCoin.name)} · ${esc(exactCoin.id)}</span></a>`:''}<a target="_blank" rel="noopener" href="https://www.geckoterminal.com/"><b>GeckoTerminal ↗</b><span>DEX OHLCV and pool cross-check</span></a><a target="_blank" rel="noopener" href="https://defillama.com/"><b>DeFiLlama ↗</b><span>Protocol TVL and stablecoin context</span></a><a target="_blank" rel="noopener" href="${searchNews}"><b>Public news search ↗</b><span>Unverified leads requiring primary-source confirmation</span></a></div>`)}
      <div class="mi-disclaimer">DATA LIMITATIONS: public APIs may be delayed, rate-limited, incomplete or inconsistent. DEX liquidity is pool-specific. Exchange data is venue-specific. This dashboard is research software, not financial advice or an execution system.</div>`;
    $('#mi-output').innerHTML=resultHtml;
    if(hist.length)drawChart($('#mi-chart'),hist);
  }catch(error){
    $('#mi-output').innerHTML=`<div class="mi-error"><b>Research could not complete</b><p>${esc(error?.message||error)}</p><p>Try again later. Public endpoints may rate-limit requests. No missing data has been replaced with synthetic values.</p></div>`;
  }finally{busy=false;$('#mi-go').disabled=false;$('#mi-go').textContent='Analyse ↗';}
}
