-- Undo 1630: puts rks_approved_sell_lines back as 1018 left it (staff with acc.invoice.create.use can read approved sell lines again).
create or replace function public.rks_approved_sell_lines(p_ff uuid)
returns table(item_name text, sac_hsn text, quantity numeric, unit text, currency text, sell_rate numeric)
language plpgsql stable security definer set search_path = public as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) then return; end if;
  if not (public.is_company_admin(v_t) or public.holds_staff(auth.uid(), v_t, 'acc.invoice.create.use')) then
    raise exception 'Not allowed.' using errcode = 'insufficient_privilege';
  end if;
  -- 1018: only a booking whose list still has the "Rates set" step waits for it
  if exists (select 1 from public.ff_steps_raw(p_ff) x where x.code in ('imp_rates_set', 'exp_rates_set'))
     and not exists (select 1 from public.ff_lifecycle_ticks k join public.lifecycle_steps st on st.id = k.step_id
                      where k.ff_shipment_id = p_ff and k.unticked_at is null and st.code in ('imp_rates_set', 'exp_rates_set')) then
    raise exception 'The rates on this booking are not approved yet.' using errcode = 'restrict_violation';
  end if;
  return query select l.item_name, l.sac_hsn, l.quantity, l.unit, l.currency, l.sell_rate
                 from public.ff_rate_lines l where l.ff_shipment_id = p_ff and l.tenant_id = v_t order by l.created_at;
end $function$;
