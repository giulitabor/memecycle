-- Pump.fun bonding-curve pools are supported by the GeckoTerminal Solana OHLCV endpoint.
insert into trench_intelligence.historical_pool_backfill(pool_address,token_mint,dex_id)
select pair_address,mint,dex_id from public.mc_token_pairs
where dex_id='pumpfun' and pair_address is not null and mint is not null
on conflict(pool_address) do update set token_mint=excluded.token_mint,dex_id=excluded.dex_id;