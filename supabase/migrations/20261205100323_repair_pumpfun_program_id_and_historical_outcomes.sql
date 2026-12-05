-- Pump.fun program id repair and trade-path outcome labels.
do $$
declare
  v_bad constant text := '6EF8rrecthR5Dkzonn8Nwu78hRvfCKubJ14M5uBEwF6P';
  v_good constant text := '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
  v_cursor record;
begin
  select * into v_cursor from trench_intelligence.ingestion_cursors where program_id=v_bad;
  if found then
    insert into trench_intelligence.ingestion_cursor_history
      (program_id,previous_signature,next_signature,previous_slot,next_slot,metadata)
    values(v_bad,v_cursor.last_signature,null,v_cursor.last_slot,null,
      jsonb_build_object('reason','invalid_program_id_replaced','correct_program_id',v_good,'old_cursor_not_reusable',true));
    delete from trench_intelligence.ingestion_cursors where program_id=v_bad;
  end if;
  insert into trench_intelligence.ingestion_cursors(program_id,last_signature,last_slot,last_block_time,metadata)
  values(v_good,null,null,null,jsonb_build_object('source','pumpfun_program_id_repair','bootstrap_required',true,'cursor_reset_at',now()))
  on conflict(program_id) do update set last_signature=null,last_slot=null,last_block_time=null,
    metadata=trench_intelligence.ingestion_cursors.metadata||excluded.metadata,updated_at=now();
  update trench_intelligence.decoded_trades set program_id=v_good where venue='pump_fun' and program_id=v_bad;
  update trench_intelligence.program_events set program_id=v_good where program_id=v_bad;
  update trench_intelligence.raw_transactions r
    set program_ids=(select array_agg(distinct case when x=v_bad then v_good else x end) from unnest(r.program_ids) x)
    where v_bad=any(r.program_ids);
  update trench_intelligence.execution_policy
    set allowed_program_ids=array_replace(allowed_program_ids,v_bad,v_good),updated_at=now()
    where v_bad=any(allowed_program_ids);
end $$;

create table if not exists trench_intelligence.historical_outcome_samples (
  sample_key text primary key, token_mint text not null,
  venue text not null check(venue in ('pump_fun','pumpswap')),
  entry_signature text not null, entry_event_index integer not null,
  entry_slot bigint not null, entry_at timestamptz not null,
  entry_price_sol numeric not null check(entry_price_sol>0), entry_amount_sol numeric,
  decode_confidence text not null, features jsonb not null default '{}'::jsonb,
  outcomes jsonb not null default '{}'::jsonb, fully_labeled boolean not null default false,
  data_version text not null default 'trade-path-v1',
  computed_at timestamptz not null default now(), created_at timestamptz not null default now()
);
create index if not exists historical_outcome_samples_entry_at_idx on trench_intelligence.historical_outcome_samples(entry_at desc);
create index if not exists historical_outcome_samples_token_entry_idx on trench_intelligence.historical_outcome_samples(token_mint,entry_at);
alter table trench_intelligence.historical_outcome_samples enable row level security;
revoke all on trench_intelligence.historical_outcome_samples from public,anon,authenticated;
grant select,insert,update,delete on trench_intelligence.historical_outcome_samples to service_role;

create or replace function public.trench_refresh_historical_outcomes(p_limit integer default 50000)
returns jsonb language plpgsql security invoker
set search_path=trench_intelligence,public,pg_temp
as $$
declare v_upserted integer:=0; v_total integer:=0;
begin
  with entries as (
    select d.signature||':'||d.event_index::text sample_key,d.token_mint,d.venue,d.signature entry_signature,
      d.event_index entry_event_index,d.slot entry_slot,d.block_time entry_at,d.price_sol entry_price_sol,
      d.amount_sol entry_amount_sol,d.decode_confidence
    from trench_intelligence.decoded_trades d
    where d.side='buy' and d.price_sol is not null and d.price_sol>0 and d.block_time is not null
      and d.decode_confidence in ('high','medium')
      and d.quote_mint='So11111111111111111111111111111111111111112'
    order by d.block_time desc,d.slot desc,d.signature,d.event_index
    limit greatest(1,least(coalesce(p_limit,50000),50000))
  ),
  shaped as (
    select e.*,jsonb_build_object(
      'pre_5m_trade_count',coalesce(f.trade_count,0),'pre_5m_buy_count',coalesce(f.buy_count,0),
      'pre_5m_sell_count',coalesce(f.sell_count,0),'pre_5m_unique_buyers',coalesce(f.unique_buyers,0),
      'pre_5m_unique_sellers',coalesce(f.unique_sellers,0),'pre_5m_buy_volume_sol',coalesce(f.buy_volume_sol,0),
      'pre_5m_sell_volume_sol',coalesce(f.sell_volume_sol,0),
      'pre_5m_buy_pressure',case when coalesce(f.buy_volume_sol,0)+coalesce(f.sell_volume_sol,0)>0
        then f.buy_volume_sol/(f.buy_volume_sol+f.sell_volume_sol) else null end
    ) features
    from entries e
    left join lateral (
      select count(*) trade_count,count(*) filter(where d.side='buy') buy_count,
        count(*) filter(where d.side='sell') sell_count,
        count(distinct d.trader) filter(where d.side='buy' and d.trader is not null) unique_buyers,
        count(distinct d.trader) filter(where d.side='sell' and d.trader is not null) unique_sellers,
        coalesce(sum(d.amount_sol) filter(where d.side='buy'),0) buy_volume_sol,
        coalesce(sum(d.amount_sol) filter(where d.side='sell'),0) sell_volume_sol
      from trench_intelligence.decoded_trades d
      where d.token_mint=e.token_mint and d.block_time>e.entry_at-interval '5 minutes'
        and d.block_time<=e.entry_at and d.price_sol is not null and d.price_sol>0
    ) f on true
  ),
  outcomes as (
    select s.sample_key,
      jsonb_object_agg(h.name,jsonb_build_object(
        'horizon_seconds',h.seconds,'observations',coalesce(p.observations,0),
        'path_high_return_pct',case when p.path_high is not null then (p.path_high/s.entry_price_sol-1)*100 else null end,
        'path_low_return_pct',case when p.path_low is not null then (p.path_low/s.entry_price_sol-1)*100 else null end,
        'target_return_pct',case when t.price_sol is not null then (t.price_sol/s.entry_price_sol-1)*100 else null end,
        'target_observed_at',t.block_time,
        'label_status',case when now()<s.entry_at+make_interval(secs=>h.seconds) then 'pending'
          when t.price_sol is not null then 'observed' else 'no_post_horizon_trade' end
      )) outcomes,
      bool_and(case when now()<s.entry_at+make_interval(secs=>h.seconds) then false else t.price_sol is not null end) fully_labeled
    from shaped s
    cross join (values('5m',300,600),('15m',900,1800),('1h',3600,7200),('6h',21600,43200),('24h',86400,172800),('7d',604800,1209600)) h(name,seconds,grace_seconds)
    left join lateral (
      select count(*) observations,max(d.price_sol) path_high,min(d.price_sol) path_low
      from trench_intelligence.decoded_trades d
      where d.token_mint=s.token_mint and d.block_time>=s.entry_at
        and d.block_time<=s.entry_at+make_interval(secs=>h.seconds)
        and d.price_sol is not null and d.price_sol>0
    ) p on true
    left join lateral (
      select d.price_sol,d.block_time from trench_intelligence.decoded_trades d
      where d.token_mint=s.token_mint and d.block_time>=s.entry_at+make_interval(secs=>h.seconds)
        and d.block_time<=s.entry_at+make_interval(secs=>(h.seconds+h.grace_seconds))
        and d.price_sol is not null and d.price_sol>0
      order by d.block_time,d.slot,d.signature,d.event_index limit 1
    ) t on true
    group by s.sample_key
  ),
  upserted as (
    insert into trench_intelligence.historical_outcome_samples
      (sample_key,token_mint,venue,entry_signature,entry_event_index,entry_slot,entry_at,entry_price_sol,
       entry_amount_sol,decode_confidence,features,outcomes,fully_labeled,data_version,computed_at)
    select s.sample_key,s.token_mint,s.venue,s.entry_signature,s.entry_event_index,s.entry_slot,s.entry_at,
      s.entry_price_sol,s.entry_amount_sol,s.decode_confidence,s.features,o.outcomes,o.fully_labeled,'trade-path-v1',now()
    from shaped s join outcomes o using(sample_key)
    on conflict(sample_key) do update set token_mint=excluded.token_mint,venue=excluded.venue,
      entry_at=excluded.entry_at,entry_price_sol=excluded.entry_price_sol,entry_amount_sol=excluded.entry_amount_sol,
      decode_confidence=excluded.decode_confidence,features=excluded.features,outcomes=excluded.outcomes,
      fully_labeled=excluded.fully_labeled,data_version=excluded.data_version,computed_at=now()
    returning 1
  )
  select count(*) into v_upserted from upserted;
  select count(*) into v_total from trench_intelligence.historical_outcome_samples;
  return jsonb_build_object('upserted',v_upserted,'total_samples',v_total,'data_version','trade-path-v1',
    'horizons',jsonb_build_array('5m','15m','1h','6h','24h','7d'),
    'price_basis','observed SOL-denominated on-chain trade prices',
    'censoring','No forward trade in horizon grace window is retained as no_post_horizon_trade, not imputed.');
end $$;
revoke all on function public.trench_refresh_historical_outcomes(integer) from public,anon,authenticated;
grant execute on function public.trench_refresh_historical_outcomes(integer) to service_role;
