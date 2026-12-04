create or replace function public.mc_agentic_trench_summary()
returns jsonb language sql stable security definer
set search_path = pg_catalog, public, trench_intelligence
as $$
with
trade_totals as (
 select count(*)::bigint total_trades,count(*) filter(where block_time>=now()-interval '24 hours')::bigint trades_24h,
 count(distinct token_mint)::bigint distinct_tokens,count(distinct trader)::bigint distinct_traders,max(block_time) latest_trade_at
 from trench_intelligence.decoded_trades
),
venue_stats as (
 select coalesce(jsonb_agg(jsonb_build_object('venue',venue,'trades',n,'tokens',tokens,'traders',traders,'latest_at',latest_at) order by n desc),'[]'::jsonb) items
 from (select venue,count(*)::bigint n,count(distinct token_mint)::bigint tokens,count(distinct trader)::bigint traders,max(block_time) latest_at from trench_intelligence.decoded_trades group by venue) v
),
wallet_stats as (
 select (select count(*)::bigint from trench_intelligence.wallet_activity_profiles) profiles,
 (select count(*)::bigint from trench_intelligence.wallet_activity_profiles where last_seen>=now()-interval '24 hours') active_24h,
 (select count(*)::bigint from trench_intelligence.wallet_funding_links) funding_links,
 (select count(distinct funder_wallet)::bigint from trench_intelligence.wallet_funding_links) distinct_funders,
 (select count(distinct funded_wallet)::bigint from trench_intelligence.wallet_funding_links) distinct_funded_wallets,
 (select count(*)::bigint from trench_intelligence.wallet_funding_clusters) funding_clusters,
 (select count(*)::bigint from trench_intelligence.wallet_funding_clusters where funded_wallet_count>=3) clusters_3plus,
 (select count(*)::bigint from trench_intelligence.wallet_funding_clusters where lower(coalesce(confidence,''))='high') high_confidence_clusters,
 (select count(*)::bigint from trench_intelligence.wallet_funding_links where minutes_before_first_buy between 0 and 60) funded_within_hour_before_buy
),
coord_stats as (
 select count(*)::bigint candidates,count(*) filter(where created_at>=now()-interval '24 hours')::bigint candidates_24h,max(created_at) latest_candidate_at,
 round(avg(coordination_score)::numeric,2) mean_score,
 coalesce(jsonb_agg(jsonb_build_object('token_mint',token_mint,'wallet_count',wallet_count,'buy_count',buy_count,'buy_volume_sol',buy_volume_sol,'cluster_share',cluster_share,'score',coordination_score,'created_at',created_at) order by coordination_score desc) filter(where rn<=10),'[]'::jsonb) top_candidates
 from (select c.*,row_number() over(order by coordination_score desc,created_at desc) rn from trench_intelligence.coordination_candidates c) x
),
cursor_stats as (
 select count(*)::bigint total,count(*) filter(where last_block_time>=now()-interval '1 hour')::bigint fresh_1h,
 count(*) filter(where last_block_time>=now()-interval '6 hours')::bigint fresh_6h,min(last_block_time) oldest_block_at,max(last_block_time) newest_block_at,
 coalesce(jsonb_agg(jsonb_build_object('program_id',program_id,'last_slot',last_slot,'last_block_time',last_block_time,'updated_at',updated_at,'age_minutes',round(extract(epoch from(now()-last_block_time))/60.0,1)) order by updated_at desc),'[]'::jsonb) programs
 from trench_intelligence.ingestion_cursors
),
run_stats as (
 select count(*)::bigint runs_24h,count(*) filter(where status='succeeded')::bigint succeeded_24h,count(*) filter(where status<>'succeeded')::bigint non_success_24h,
 max(finished_at) latest_finished_at,coalesce(sum(coalesce(trades_decoded,0))::bigint,0) decoded_in_runs_24h,
 coalesce(sum(coalesce(transfers_decoded,0))::bigint,0) transfers_in_runs_24h
 from trench_intelligence.ingestion_runs where started_at>=now()-interval '24 hours'
),
strategy_stats as (
 select count(*)::bigint decisions,count(*) filter(where created_at>=now()-interval '24 hours')::bigint decisions_24h,
 count(*) filter(where decision='BLOCKED')::bigint blocked,count(*) filter(where decision='REJECT')::bigint rejected,
 count(*) filter(where decision='WATCH')::bigint watch,count(*) filter(where decision='APPROVE')::bigint approved,
 round(avg(score)::numeric,2) mean_score,count(*) filter(where reason->>'risk_status'='reject')::bigint risk_reject,
 count(*) filter(where reason->>'risk_status'='watch')::bigint risk_watch,count(*) filter(where reason->>'risk_status'='missing')::bigint risk_missing,
 count(*) filter(where coalesce((reason->>'unique_buyers')::int,0)<=1)::bigint one_or_fewer_buyers
 from trench_intelligence.strategy_decisions
),
risk_stats as (
 select count(*)::bigint assessments,count(*) filter(where status='pass')::bigint pass,count(*) filter(where status='watch')::bigint watch,
 count(*) filter(where status='reject')::bigint reject,count(*) filter(where status='unknown')::bigint unknown,max(assessed_at) latest_assessed_at
 from trench_intelligence.token_risk_assessments
),
top_tokens as (
 select coalesce(jsonb_agg(jsonb_build_object('token_mint',token_mint,'buy_events',buy_events,'sell_events',sell_events,'unique_buyers',unique_buyers,'unique_sellers',unique_sellers,'buy_volume_sol',buy_volume_sol,'sell_volume_sol',sell_volume_sol,'latest_trade_at',latest_trade_at) order by buy_events desc,buy_volume_sol desc),'[]'::jsonb) items
 from (select token_mint,count(*) filter(where event_type='BuyEvent')::bigint buy_events,count(*) filter(where event_type='SellEvent')::bigint sell_events,
 count(distinct trader) filter(where event_type='BuyEvent')::bigint unique_buyers,count(distinct trader) filter(where event_type='SellEvent')::bigint unique_sellers,
 coalesce(sum(amount_sol) filter(where event_type='BuyEvent'),0)::numeric(24,8) buy_volume_sol,
 coalesce(sum(amount_sol) filter(where event_type='SellEvent'),0)::numeric(24,8) sell_volume_sol,max(block_time) latest_trade_at
 from trench_intelligence.decoded_trades where block_time>=now()-interval '24 hours' and event_type in('BuyEvent','SellEvent')
 group by token_mint order by count(*) desc limit 20) t
),
paper_stats as (
 select (select count(*)::bigint from trench_intelligence.paper_positions where status='open') open_positions,
 (select count(*)::bigint from trench_intelligence.paper_orders) orders,(select count(*)::bigint from trench_intelligence.paper_fills) fills,
 (select count(*)::bigint from trench_intelligence.strategy_signals) signals
)
select jsonb_build_object('generated_at',now(),'trades',(select to_jsonb(trade_totals) from trade_totals),
 'venues',(select items from venue_stats),'wallets',(select to_jsonb(wallet_stats) from wallet_stats),
 'coordination',(select to_jsonb(coord_stats) from coord_stats),'ingestion',(select to_jsonb(cursor_stats) from cursor_stats),
 'runs',(select to_jsonb(run_stats) from run_stats),'strategy',(select to_jsonb(strategy_stats) from strategy_stats),
 'risk',(select to_jsonb(risk_stats) from risk_stats),'top_tokens',(select items from top_tokens),'paper',(select to_jsonb(paper_stats) from paper_stats),
 'data_quality',jsonb_build_object('buy_sell_classification','BuyEvent/SellEvent event names are used; decoded_trades.side is excluded because existing rows contain inconsistent side labels.',
 'wallet_identity','Wallet addresses are never returned.','cluster_interpretation','Funding and coordination links are evidence, not proof of common beneficial ownership.',
 'venue_coverage','Current decoded archive includes PumpSwap and Pump.fun; complete Solana DEX coverage is not claimed.'));
$$;
revoke all on function public.mc_agentic_trench_summary() from public;
revoke all on function public.mc_agentic_trench_summary() from anon;
revoke all on function public.mc_agentic_trench_summary() from authenticated;
grant execute on function public.mc_agentic_trench_summary() to service_role;
