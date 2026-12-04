-- Preserve normalized buy/sell direction. PumpSwap event names are not equivalent to
-- token direction when the WSOL leg is the pool base asset.
do $$
declare definition text;
begin
  select pg_get_functiondef('public.mc_agentic_trench_summary()'::regprocedure) into definition;
  definition := replace(definition, 'event_type=''BuyEvent''', 'side=''buy''');
  definition := replace(definition, 'event_type=''SellEvent''', 'side=''sell''');
  definition := replace(definition,
    'BuyEvent/SellEvent event names are used; decoded_trades.side is not used because existing rows contain inconsistent side labels.',
    'decoded_trades.side is the normalized token direction. PumpSwap BuyEvent/SellEvent names can invert token direction when WSOL is the base mint.');
  execute definition;
end $$;

-- Record qualified/watch research signals without creating simulated orders.
do $$
declare definition text;
begin
  select pg_get_functiondef('public.trench_pipeline_analyze(text[])'::regprocedure) into definition;
  definition := replace(
    definition,
    '    insert into trench_intelligence.strategy_decisions(token_mint,strategy,decision,score,reason,source_signature)
    values(m,v_strategy,v_decision,v_score,v_reason,v_sig);
    n:=n+1;',
    '    insert into trench_intelligence.strategy_decisions(token_mint,strategy,decision,score,reason,source_signature)
    values(m,v_strategy,v_decision,v_score,v_reason,v_sig);
    if v_decision in (''QUALIFIED'',''WATCH'') and not exists (
      select 1 from trench_intelligence.strategy_signals s
      where s.token_mint=m
        and s.signal_type=case when v_decision=''QUALIFIED'' then ''research_candidate'' else ''research_watch'' end
        and s.source_signature is not distinct from v_sig
    ) then
      insert into trench_intelligence.strategy_signals(strategy,token_mint,quote_mint,signal_type,score,reason,source_signature)
      values(v_strategy,m,null,
        case when v_decision=''QUALIFIED'' then ''research_candidate'' else ''research_watch'' end,
        v_score,
        v_reason || jsonb_build_object(''execution_disabled'',true,''origin'',''trench_pipeline_analyze'',''signal_semantics'',''research observation only; not an order''),
        v_sig);
    end if;
    n:=n+1;'
  );
  if position('research_candidate' in definition)=0 then
    raise exception 'Could not patch trench_pipeline_analyze signal persistence anchor';
  end if;
  execute definition;
end $$;
