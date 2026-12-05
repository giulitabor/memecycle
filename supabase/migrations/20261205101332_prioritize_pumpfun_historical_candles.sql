create or replace function public.trench_worker_get_market_history_queue(p_limit integer default 5)
returns table(pool_address text,token_mint text,dex_id text,next_before_timestamp bigint)
language sql security invoker
set search_path=trench_intelligence,public,pg_temp
as $$
  select q.pool_address,q.token_mint,q.dex_id,q.next_before_timestamp
  from trench_intelligence.historical_pool_backfill q
  where not q.completed and (q.last_error is null or q.updated_at<now()-interval '10 minutes')
  order by case when q.dex_id='pumpfun' then 0 else 1 end,q.attempts asc,q.updated_at asc
  limit greatest(1,least(coalesce(p_limit,5),10));
$$;
revoke all on function public.trench_worker_get_market_history_queue(integer) from public,anon,authenticated;
grant execute on function public.trench_worker_get_market_history_queue(integer) to service_role;