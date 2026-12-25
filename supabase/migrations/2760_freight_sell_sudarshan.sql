-- 2760 (Siddharth, 22 Dec): "prefill only for him and sell should be available only to him thats it, no other staff" (Sudarshan sir).
-- The Ocean Freight prefill of 2750 shows the agent sell rate, so it is now one tick, "rb.invoicing.freight_sell.view", held only by
-- Sudarshan Birwedkar at RKS. Everyone without the tick gets nothing back and their sales invoice opens blank, as before 2750.
-- The tick shows in the usual access screen, so a later change needs no SQL. Undo: 2760_undo.sql.
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('rb.invoicing.freight_sell.view', 'rks', 'Booking (RKS)', 'Invoicing tab: new sales invoice starts with Ocean Freight at the sell rate (shows the sell rate): see', 'view', null, 4320)
on conflict (key) do nothing;

insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, 'page', false, true, null, c.sort
  from public.access_catalogue c cross join public.tenants t
 where c.key = 'rb.invoicing.freight_sell.view' and public.is_rks_tenant(t.id)
on conflict (company_id, key) do nothing;

insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, 'rb.invoicing.freight_sell.view', '2760: Siddharth, Ocean Freight from the sell rate'
  from public.memberships m
 where m.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8'::uuid and public.is_rks_tenant(m.tenant_id)
   and not exists (select 1 from public.access_grants g where g.tenant_id = m.tenant_id and g.user_id = m.user_id and g.key = 'rb.invoicing.freight_sell.view');

create or replace function public.rks_freight_from_sell(p_ff uuid)
returns table (container_type text, quantity int, currency text, sell_rate numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t and public.ff_rules_tenant(s.tenant_id)) then return; end if;
  -- 2760: only a staff login holding the tick (Sudarshan sir); anyone else gets no rows and a blank invoice
  if not public.holds_staff(auth.uid(), v_t, 'rb.invoicing.freight_sell.view') then return; end if;
  return query
    select r.container_type, coalesce(nullif(b.n, 0), nullif(r.saved_qty, 0), 1)::int, r.currency, r.sell_rate
      from public.ff_agent_rates r
      left join public.rks_booking_box_types(p_ff) b on b.size_type = r.container_type
     where r.ff_shipment_id = p_ff and r.tenant_id = v_t and coalesce(r.sell_rate, 0) > 0
     order by r.container_type;
end $$;
