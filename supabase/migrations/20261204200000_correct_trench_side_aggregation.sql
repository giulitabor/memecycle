CREATE OR REPLACE FUNCTION public.mc_agentic_trench_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'trench_intelligence'
AS $function$
with
trade_totals as (
  select
    count(*)::bigint as total_trades,
    count(*) filter (where block_time >= now() - interval '24 hours')::bigint as trades_24h,
    count(distinct token_mint)::bigint as distinct_tokens,
    count(distinct trader)::bigint as distinct_traders,
    max(block_time) as latest_trade_at
  from trench_intelligence.decoded_trades
),
venue_stats as (
  select coalesce(jsonb_agg(jsonb_build_object(
    'venue', venue, 'trades', n, 'tokens', tokens, 'traders', traders, 'latest_at', latest_at
  ) order by n desc), '[]'::jsonb) as items
  from (
    select venue, count(*)::bigint n, count(distinct token_mint)::bigint tokens,
      count(distinct trader)::bigint traders, max(block_time) latest_at
    from trench_intelligence.decoded_trades
    group by venue
  ) v
),
wallet_stats as (
  select
    (select count(*)::bigint from trench_intelligence.wallet_activity_profiles) as profiles,
    (select count(*)::bigint from trench_intelligence.wallet_activity_profiles where last_seen >= now()-interval '24 hours') as active_24h,
    (select count(*)::bigint from trench_intelligence.wallet_funding_links) as funding_links,
    (select count(distinct funder_wallet)::bigint from trench_intelligence.wallet_funding_links) as distinct_funders,
    (select count(distinct funded_wallet)::bigint from trench_intelligence.wallet_funding_links) as distinct_funded_wallets,
    (select count(*)::bigint from trench_intelligence.wallet_funding_clusters) as funding_clusters,
    (select count(*)::bigint from trench_intelligence.wallet_funding_clusters where funded_wallet_count >= 3) as clusters_3plus,
    (select count(*)::bigint from trench_intelligence.wallet_funding_clusters where lower(coalesce(confidence,'')) = 'high') as high_confidence_clusters,
    (select count(*)::bigint from trench_intelligence.wallet_funding_links where minutes_before_first_buy between 0 and 60) as funded_within_hour_before_buy
),
coord_stats as (
  select count(*)::bigint as candidates,
    count(*) filter (where created_at >= now()-interval '24 hours')::bigint as candidates_24h,
    max(created_at) as latest_candidate_at,
    round(avg(coordination_score)::numeric,2) as mean_score,
    coalesce(jsonb_agg(jsonb_build_object('token_mint',token_mint,'wallet_count',wallet_count,'buy_count',buy_count,'buy_volume_sol',buy_volume_sol,'cluster_share',cluster_share,'score',coordination_score,'created_at',created_at) order by coordination_score desc) filter (where rn <= 10),'[]'::jsonb) as top_candidates
  from (
    select c.*, row_number() over(order by coordination_score desc, created_at desc) rn
    from trench_intelligence.coordination_candidates c
  ) x
),
cursor_stats as (
  select count(*)::bigint as total,
    count(*) filter (where last_block_time >= now()-interval '1 hour')::bigint as fresh_1h,
    count(*) filter (where last_block_time >= now()-interval '6 hours')::bigint as fresh_6h,
    min(last_block_time) as oldest_block_at,
    max(last_block_time) as newest_block_at,
    coalesce(jsonb_agg(jsonb_build_object('program_id',program_id,'last_slot',last_slot,'last_block_time',last_block_time,'updated_at',updated_at,'age_minutes',round(extract(epoch from (now()-last_block_time))/60.0,1)) order by updated_at desc),'[]'::jsonb) as programs
  from trench_intelligence.ingestion_cursors
),
run_stats as (
  select count(*)::bigint as runs_24h,
    count(*) filter(where status='succeeded')::bigint as succeeded_24h,
    count(*) filter(where status<>'succeeded')::bigint as non_success_24h,
    max(finished_at) as latest_finished_at,
    coalesce(sum(coalesce(trades_decoded,0))::bigint,0) as decoded_in_runs_24h,
    coalesce(sum(coalesce(transfers_decoded,0))::bigint,0) as transfers_in_runs_24h
  from trench_intelligence.ingestion_runs
  where started_at >= now()-interval '24 hours'
),
strategy_stats as (
  select count(*)::bigint as decisions,
    count(*) filter(where created_at >= now()-interval '24 hours')::bigint as decisions_24h,
    count(*) filter(where decision='BLOCKED')::bigint as blocked,
    count(*) filter(where decision='REJECT')::bigint as rejected,
    count(*) filter(where decision='WATCH')::bigint as watch,
    count(*) filter(where decision='APPROVE')::bigint as approved,
    round(avg(score)::numeric,2) as mean_score,
    count(*) filter(where reason->>'risk_status'='reject')::bigint as risk_reject,
    count(*) filter(where reason->>'risk_status'='watch')::bigint as risk_watch,
    count(*) filter(where reason->>'risk_status'='missing')::bigint as risk_missing,
    count(*) filter(where coalesce((reason->>'unique_buyers')::int,0) <= 1)::bigint as one_or_fewer_buyers
  from trench_intelligence.strategy_decisions
),
risk_stats as (
  select count(*)::bigint as assessments,
    count(*) filter(where status='pass')::bigint as pass,
    count(*) filter(where status='watch')::bigint as watch,
    count(*) filter(where status='reject')::bigint as reject,
    count(*) filter(where status='unknown')::bigint as unknown,
    max(assessed_at) as latest_assessed_at
  from trench_intelligence.token_risk_assessments
),
top_tokens as (
  select coalesce(jsonb_agg(jsonb_build_object(
    'token_mint',token_mint,'buy_events',buy_events,'sell_events',sell_events,
    'unique_buyers',unique_buyers,'unique_sellers',unique_sellers,
    'buy_volume_sol',buy_volume_sol,'sell_volume_sol',sell_volume_sol,'latest_trade_at',latest_trade_at
  ) order by buy_events desc, buy_volume_sol desc),'[]'::jsonb) as items
  from (
    select token_mint,
      count(*) filter(where side='buy')::bigint buy_events,
      count(*) filter(where side='sell')::bigint sell_events,
      count(distinct trader) filter(where side='buy')::bigint unique_buyers,
      count(distinct trader) filter(where side='sell')::bigint unique_sellers,
      coalesce(sum(amount_sol) filter(where side='buy'),0)::numeric(24,8) buy_volume_sol,
      coalesce(sum(amount_sol) filter(where side='sell'),0)::numeric(24,8) sell_volume_sol,
      max(block_time) latest_trade_at
    from trench_intelligence.decoded_trades
    where block_time >= now()-interval '24 hours'
      and event_type in ('BuyEvent','SellEvent')
    group by token_mint
    order by count(*) desc
    limit 20
  ) t
),
paper_stats as (
  select
    (select count(*)::bigint from trench_intelligence.paper_positions where status='open') as open_positions,
    (select count(*)::bigint from trench_intelligence.paper_orders) as orders,
    (select count(*)::bigint from trench_intelligence.paper_fills) as fills,
    (select count(*)::bigint from trench_intelligence.strategy_signals) as signals
)
select jsonb_build_object(
  'generated_at', now(),
  'trades', (select to_jsonb(trade_totals) from trade_totals),
  'venues', (select items from venue_stats),
  'wallets', (select to_jsonb(wallet_stats) from wallet_stats),
  'coordination', (select to_jsonb(coord_stats) from coord_stats),
  'ingestion', (select to_jsonb(cursor_stats) from cursor_stats),
  'runs', (select to_jsonb(run_stats) from run_stats),
  'strategy', (select to_jsonb(strategy_stats) from strategy_stats),
  'risk', (select to_jsonb(risk_stats) from risk_stats),
  'top_tokens', (select items from top_tokens),
  'paper', (select to_jsonb(paper_stats) from paper_stats),
  'data_quality', jsonb_build_object(
    'buy_sell_classification','decoded_trades.side is the normalized token direction. PumpSwap BuyEvent/SellEvent names can invert token direction when WSOL is the base mint.',
    'wallet_identity','Wallet addresses are not returned by this function.',
    'cluster_interpretation','Funding links and coordination candidates are evidence, not proof of common beneficial ownership.',
    'venue_coverage','Current decoded trade archive contains PumpSwap and Pump.fun; no inference of complete Solana DEX coverage.'
  )
);
$function$
;
revoke all on function public.mc_agentic_trench_summary() from public, anon, authenticated;
grant execute on function public.mc_agentic_trench_summary() to service_role;
