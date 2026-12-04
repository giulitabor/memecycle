create or replace function public.mc_get_trench_wallet_batch(
  p_since timestamptz,
  p_offset integer default 0,
  p_limit integer default 1000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, trench_intelligence, pg_temp
as $$
declare
  v_trades jsonb;
  v_funding_links jsonb;
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.block_time, x.signature, x.event_index), '[]'::jsonb)
    into v_trades
  from (
    select signature,event_index,venue,event_type,token_mint,quote_mint,side,trader,pool,
           token_amount_raw,token_decimals,amount_sol,price_sol,decode_confidence,event_payload,slot,block_time
    from trench_intelligence.decoded_trades
    where block_time >= p_since
      and venue in ('pumpswap','pump_fun')
      and event_type in ('BuyEvent','SellEvent','TradeEvent')
      and decode_confidence = 'high'
    order by block_time asc,signature asc,event_index asc
    limit least(greatest(coalesce(p_limit,1000),1),1000)
    offset greatest(coalesce(p_offset,0),0)
  ) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.first_funding_at desc), '[]'::jsonb)
    into v_funding_links
  from (
    select funder_wallet,funded_wallet,first_funding_at,first_buy_at,
           minutes_before_first_buy,funded_mints,confidence
    from trench_intelligence.wallet_funding_links
    where first_buy_at is not null
      and confidence in ('medium','high')
    order by first_funding_at desc
    limit 1000
  ) x;

  return jsonb_build_object('trades',v_trades,'funding_links',v_funding_links);
end;
$$;

revoke all on function public.mc_get_trench_wallet_batch(timestamptz,integer,integer) from public, anon, authenticated;
grant execute on function public.mc_get_trench_wallet_batch(timestamptz,integer,integer) to service_role;
