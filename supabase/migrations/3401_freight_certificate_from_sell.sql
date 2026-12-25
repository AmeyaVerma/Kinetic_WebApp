-- 3401 (F59, F158). The freight certificate takes the sell rate the Admins entered on the booking: container type, count, currency and sell, never buy, rebate
-- or anything else, to a person who may make documents, on an import, at RKS only. Linking a customer to its Zoho contact works again: since the table took one
-- link per GSTIN, saving a link always failed; and the contact holding the customer's own GSTIN is offered (F158), a person presses Link.
insert into public._functions_before (migration, signature, body)
select 3401, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.link_party_zoho(uuid, text)']) x on conflict do nothing;

create or replace function public.ff_cert_freight(p_ff uuid) returns table(container_type text, quantity integer, currency text, sell_rate numeric)
language sql stable security definer set search_path to 'public' as $function$
  select r.container_type, coalesce(nullif(b.n, 0), nullif(r.saved_qty, 0), 1)::int, r.currency, r.sell_rate
    from public.ff_shipments s join public.ff_agent_rates r on r.ff_shipment_id = s.id and r.tenant_id = s.tenant_id
    left join public.rks_booking_box_types(p_ff) b on b.size_type = r.container_type
   where s.id = p_ff and s.tenant_id = public.auth_tenant_id() and s.deleted_at is null and s.booking_type = 'Import' and public.is_rks_tenant(s.tenant_id)
     and public.is_staff() and public.can('rb.documents.generate.use') and coalesce(r.sell_rate, 0) > 0
   order by r.container_type $function$;
revoke all on function public.ff_cert_freight(uuid) from public, anon;
grant execute on function public.ff_cert_freight(uuid) to authenticated;

do $x$
declare d text := pg_get_functiondef('public.link_party_zoho(uuid, text)'::regprocedure); a text := 'on conflict (tenant_id, party_id) do update';
begin
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3401: link_party_zoho is not as expected'; end if;
  execute replace(d, a, 'on conflict (tenant_id, party_id, (coalesce(upper(trim(both from gstin)), ''''))) do update');
end $x$;

create or replace function public.party_zoho_same_gstin(p_party uuid) returns table(contact_id text, contact_name text, gst_no text) language sql stable security definer set search_path to 'public' as $function$
  select z.zoho_contact_id, z.name, z.gstin from public.parties p join public.zoho_contacts z on z.tenant_id = p.tenant_id and upper(trim(z.gstin)) = upper(trim(p.gstin))
   where p.id = p_party and p.tenant_id = public.auth_tenant_id() and length(trim(p.gstin)) = 15 and public.is_staff() and public.acc_gate('acc.zoho.use', false)
     and coalesce(z.contact_type, 'customer') <> 'vendor' and coalesce(z.status, 'active') = 'active'
     and not exists (select 1 from public.party_zoho_links l where l.tenant_id = z.tenant_id and l.zoho_contact_id = z.zoho_contact_id)
   order by z.name limit 5 $function$;
revoke all on function public.party_zoho_same_gstin(uuid) from public, anon;
grant execute on function public.party_zoho_same_gstin(uuid) to authenticated;
