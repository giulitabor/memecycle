create table if not exists market_data.pumpdata_cursors(
 feed text primary key,
 next_since bigint not null,
 last_fetched_at timestamptz,
 last_kept_since bigint,
 last_error text,
 updated_at timestamptz not null default now()
);
insert into market_data.pumpdata_cursors(feed,next_since)
values('large_trades',floor(extract(epoch from now()-interval '1 hour'))::bigint)
on conflict(feed) do nothing;

create or replace function public.mc_pumpdata_get_cursor(p_feed text default 'large_trades')
returns jsonb language sql security definer
set search_path=market_data,public,pg_temp
as $$
 select coalesce((select jsonb_build_object('feed',feed,'next_since',next_since,'last_fetched_at',last_fetched_at,
  'last_kept_since',last_kept_since,'last_error',last_error)
 from market_data.pumpdata_cursors where feed=p_feed),jsonb_build_object('feed',p_feed,'next_since',floor(extract(epoch from now()-interval '1 hour'))::bigint));
$$;

create or replace function public.mc_pumpdata_update_cursor(
 p_feed text,p_next_since bigint,p_kept_since bigint default null,p_error text default null
) returns boolean language plpgsql security definer
set search_path=market_data,public,pg_temp
as $$
declare v_ok boolean;
begin
 insert into market_data.pumpdata_cursors(feed,next_since,last_fetched_at,last_kept_since,last_error,updated_at)
 values(p_feed,coalesce(p_next_since,floor(extract(epoch from now()-interval '1 hour'))::bigint),now(),p_kept_since,p_error,now())
 on conflict(feed) do update set next_since=greatest(market_data.pumpdata_cursors.next_since,excluded.next_since),
  last_fetched_at=now(),last_kept_since=excluded.last_kept_since,last_error=excluded.last_error,updated_at=now()
 returning true into v_ok;
 return coalesce(v_ok,false);
end $$;
revoke all on function public.mc_pumpdata_get_cursor(text) from public,anon,authenticated;
revoke all on function public.mc_pumpdata_update_cursor(text,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.mc_pumpdata_get_cursor(text) to service_role;
grant execute on function public.mc_pumpdata_update_cursor(text,bigint,bigint,text) to service_role;
