do $$
declare v_def text;
begin
 v_def:=pg_get_functiondef('public.mc_agentic_trench_summary()'::regprocedure);
 v_def:=replace(v_def,'FUNCTION public.mc_agentic_trench_summary()','FUNCTION public.mc_agentic_trench_summary_base()');
 execute v_def;
end $$;

create or replace function public.mc_agentic_trench_summary()
returns jsonb
language sql stable security definer
set search_path=pg_catalog,public,trench_intelligence
as $$
with base as (
 select public.mc_agentic_trench_summary_base() as payload
),
programs as (
 select coalesce(jsonb_agg(jsonb_build_object(
  'program_id',program_id,'last_slot',last_slot,'last_block_time',last_block_time,'updated_at',updated_at,
  'age_minutes',round(extract(epoch from (now()-last_block_time))/60.0,1),
  'page_size',coalesce((metadata->>'page_size')::integer,0),
  'signatures_seen',coalesce((metadata->>'signatures_seen')::integer,0),
  'hydrated_signatures',coalesce((metadata->>'hydrated')::integer,0),
  'hydration_ratio',case when coalesce((metadata->>'signatures_seen')::integer,0)>0
    then round(coalesce((metadata->>'hydrated')::numeric,0)/(metadata->>'signatures_seen')::numeric,4) else null end,
  'coverage_mode',case when coalesce((metadata->>'signatures_seen')::integer,0)>coalesce((metadata->>'hydrated')::integer,0)
    then 'budgeted_sample' else 'complete_page' end
 ) order by updated_at desc),'[]'::jsonb) as items
 from trench_intelligence.ingestion_cursors
)
select jsonb_set(
 jsonb_set(base.payload,'{ingestion,programs}',programs.items,true),
 '{data_quality,onchain_coverage}',
 to_jsonb('Solana RPC hydration is budgeted sampling: signatures_seen is the returned page size and hydrated_signatures is the subset decoded. PumpData large-trade feed is a separate USD 1,000+ trade sample, not a complete replacement for all swaps.'::text),
 true
)
from base,programs;
$$;
revoke all on function public.mc_agentic_trench_summary_base() from public,anon,authenticated;
revoke all on function public.mc_agentic_trench_summary() from public,anon,authenticated;
grant execute on function public.mc_agentic_trench_summary_base() to service_role;
grant execute on function public.mc_agentic_trench_summary() to service_role;
