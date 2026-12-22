drop function if exists public.rks_freight_from_sell(uuid);
do $$
declare d text := pg_get_functiondef('public.save_agent_rates(uuid,jsonb,text)'::regprocedure);
        n text := $o$if not public.acc_gate('rb.rates.agent.use', (public.auth_role() = 'admin')) then raise exception 'You cannot change the agent rates.' using errcode = 'insufficient_privilege'; end if;$o$;
        o text := $n$if not public.is_company_admin(v_t) then raise exception 'Only an Admin can set or change the agent rates.' using errcode = 'insufficient_privilege'; end if;$n$;
begin
  if position(o in d) = 0 then raise exception '2750 undo: gate text not found'; end if;
  execute replace(d, o, n);
end $$;
