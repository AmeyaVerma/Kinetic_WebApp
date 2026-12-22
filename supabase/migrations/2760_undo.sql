-- Undo 2760: the tick goes, and the prefill goes back to 2750 (anyone who may raise an invoice).
delete from public.access_grants where key = 'rb.invoicing.freight_sell.view';
delete from public.access_items where key = 'rb.invoicing.freight_sell.view';
delete from public.access_catalogue where key = 'rb.invoicing.freight_sell.view';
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
