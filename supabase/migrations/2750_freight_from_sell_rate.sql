-- 2750 (Siddharth, 22 Dec): "ocean freight/freight in an invoice will be taken from the sell rate we put as admins only".
-- 1. rks_freight_from_sell(p_ff): the booking's agent sell rate per container type with the live box count, for prefilling the
--    Ocean Freight line of a new sales invoice. Anyone who may raise an invoice on the booking gets ONLY the sell rate (never buy,
--    rebate, incentive or profit); the line stays editable on the invoice ("prefill but editable").
-- 2. save_agent_rates: setting or changing the agent rates (sell, buy, rebate, incentive) is for Admins only, whatever is ticked.
create or replace function public.rks_freight_from_sell(p_ff uuid)
returns table (container_type text, quantity int, currency text, sell_rate numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t and public.ff_rules_tenant(s.tenant_id)) then return; end if;
  if not (public.is_company_admin(v_t) or public.holds_staff(auth.uid(), v_t, 'acc.invoice.create.use') or public.holds_staff(auth.uid(), v_t, 'rb.invoicing.use')) then
    raise exception 'Not allowed.' using errcode = 'insufficient_privilege';
  end if;
  return query
    select r.container_type, coalesce(nullif(b.n, 0), nullif(r.saved_qty, 0), 1)::int, r.currency, r.sell_rate
      from public.ff_agent_rates r
      left join public.rks_booking_box_types(p_ff) b on b.size_type = r.container_type
     where r.ff_shipment_id = p_ff and r.tenant_id = v_t and coalesce(r.sell_rate, 0) > 0
     order by r.container_type;
end $$;
revoke all on function public.rks_freight_from_sell(uuid) from public, anon;
grant execute on function public.rks_freight_from_sell(uuid) to authenticated;

do $$
declare d text := pg_get_functiondef('public.save_agent_rates(uuid,jsonb,text)'::regprocedure);
        o text := $o$if not public.acc_gate('rb.rates.agent.use', (public.auth_role() = 'admin')) then raise exception 'You cannot change the agent rates.' using errcode = 'insufficient_privilege'; end if;$o$;
        n text := $n$if not public.is_company_admin(v_t) then raise exception 'Only an Admin can set or change the agent rates.' using errcode = 'insufficient_privilege'; end if;$n$;
begin
  if position(o in d) = 0 then raise exception '2750: save_agent_rates gate text not found'; end if;
  execute replace(d, o, n);
end $$;
