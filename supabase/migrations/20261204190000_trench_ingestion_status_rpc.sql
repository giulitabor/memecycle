create or replace function public.mc_get_trench_ingestion_status()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, trench_intelligence, pg_temp
as $$
declare
  v_runs jsonb;
  v_cursors jsonb;
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.finished_at desc), '[]'::jsonb)
    into v_runs
  from (
    select status,finished_at,trades_decoded,errors
    from trench_intelligence.ingestion_runs
    order by finished_at desc
    limit 10
  ) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc), '[]'::jsonb)
    into v_cursors
  from (
    select program_id,last_slot,last_block_time,updated_at,metadata
    from trench_intelligence.ingestion_cursors
    order by updated_at desc
  ) x;

  return jsonb_build_object(
    'decoded_trade_count',(select count(*) from trench_intelligence.decoded_trades),
    'distinct_traders',(select count(distinct trader) from trench_intelligence.decoded_trades where trader is not null),
    'distinct_tokens',(select count(distinct token_mint) from trench_intelligence.decoded_trades where token_mint is not null),
    'latest_trade_at',(select max(block_time) from trench_intelligence.decoded_trades),
    'recent_runs',v_runs,
    'program_cursors',v_cursors
  );
end;
$$;

revoke all on function public.mc_get_trench_ingestion_status() from public, anon, authenticated;
grant execute on function public.mc_get_trench_ingestion_status() to service_role;