-- 0672 (Wave 3, Siddharth 11 Dec): once the rates on a booking are approved, Accounts can raise the customer invoice without an Admin. Not applied by DEV 25.
-- "Rates approved" = the lifecycle step "Rates set: sell, buy, rebate (Admin approves)" (imp_rates_set / exp_rates_set) is ticked.
-- Accounts cannot read the rate tables (money is Admin only), so this function hands over the SELL lines only (name, SAC, quantity, unit, currency, rate; never buy or rebate),
-- and only for a booking whose rates step is ticked, only to an Admin or a person holding the create-invoice tick. The invoice itself is still made and locked by create_tax_invoice.
create or replace function public.rks_approved_sell_lines(p_ff uuid)
returns table (item_name text, sac_hsn text, quantity numeric, unit text, currency text, sell_rate numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) then return; end if;
  if not (public.is_company_admin(v_t) or public.holds_staff(auth.uid(), v_t, 'acc.invoice.create.use')) then
    raise exception 'Not allowed.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.ff_lifecycle_ticks k join public.lifecycle_steps st on st.id = k.step_id
                  where k.ff_shipment_id = p_ff and k.unticked_at is null and st.code in ('imp_rates_set', 'exp_rates_set')) then
    raise exception 'The rates on this booking are not approved yet.' using errcode = 'restrict_violation';
  end if;
  return query select l.item_name, l.sac_hsn, l.quantity, l.unit, l.currency, l.sell_rate
                 from public.ff_rate_lines l where l.ff_shipment_id = p_ff and l.tenant_id = v_t order by l.created_at;
end $$;
revoke all on function public.rks_approved_sell_lines(uuid) from public, anon;
grant execute on function public.rks_approved_sell_lines(uuid) to authenticated;
