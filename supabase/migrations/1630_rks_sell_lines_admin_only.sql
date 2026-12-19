-- 1630 RKS: approved sell lines for Admins only (Ameya, 19 Dec 2026).
-- His rules: "Just hide sell rates" (12 Dec) and, for the Rates section on the booking overview, "it should be only for admin please make
-- sure of that" (19 Dec). The rate lines table already refuses staff (policy rks_money_admin_only), but rks_approved_sell_lines still
-- handed the sell lines to staff holding acc.invoice.create.use. Only Admins use it in the app ("Start from approved rates"), so on a
-- tenant under the RKS rules (ff_rules_tenant, the same test as rks_money_admin_only) it now answers Admins only.
-- Kinetic and Fedrex: unchanged. The 1018 "Rates set" step check is kept word for word.
create or replace function public.rks_approved_sell_lines(p_ff uuid)
returns table(item_name text, sac_hsn text, quantity numeric, unit text, currency text, sell_rate numeric)
language plpgsql stable security definer set search_path = public as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) then return; end if;
  if not (public.is_company_admin(v_t) or public.holds_staff(auth.uid(), v_t, 'acc.invoice.create.use')) then
    raise exception 'Not allowed.' using errcode = 'insufficient_privilege';
  end if;
  -- 1630: on RKS, sell rates are for Admins only
  if public.ff_rules_tenant(v_t) and not public.is_company_admin(v_t) then
    raise exception 'Sell rates are for Admins only.' using errcode = 'insufficient_privilege';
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
revoke all on function public.rks_approved_sell_lines(uuid) from public, anon;
grant execute on function public.rks_approved_sell_lines(uuid) to authenticated;
