-- Crypto.com Exchange spot + derivatives provenance ingestion.
create or replace function public.mc_crypto_com_upsert_instruments(p_instruments jsonb default '[]'::jsonb)
returns integer language plpgsql set search_path='' as $func$
declare n integer := 0;
begin
  insert into market_data.instruments(instrument_key,asset_class,base_asset,quote_asset,canonical_name,exchange,exchange_symbol,contract_type,metadata,updated_at)
  select x.instrument_key,x.asset_class,x.base_asset,x.quote_asset,x.canonical_name,'Crypto.com Exchange',x.exchange_symbol,x.contract_type,coalesce(x.metadata,'{}'::jsonb),now()
  from jsonb_to_recordset(coalesce(p_instruments,'[]'::jsonb)) as x(instrument_key text,asset_class text,base_asset text,quote_asset text,canonical_name text,exchange_symbol text,contract_type text,metadata jsonb)
  where x.instrument_key is not null and x.exchange_symbol is not null
  on conflict(instrument_key) do update set asset_class=excluded.asset_class,base_asset=excluded.base_asset,quote_asset=excluded.quote_asset,canonical_name=excluded.canonical_name,exchange=excluded.exchange,exchange_symbol=excluded.exchange_symbol,contract_type=excluded.contract_type,metadata=excluded.metadata,updated_at=now();
  get diagnostics n = row_count; return n;
end $func$;
revoke all on function public.mc_crypto_com_upsert_instruments(jsonb) from public,anon,authenticated;
grant execute on function public.mc_crypto_com_upsert_instruments(jsonb) to service_role;

grant usage on schema market_data to service_role;
grant insert,update on market_data.instruments to service_role;
