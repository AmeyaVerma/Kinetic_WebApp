-- A second run stops here and changes nothing; 3679_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3679 and signature = '(done)') then raise exception '3679 has already been run. Nothing was changed.'; end if; end $once$;
-- 3679 (1) Zoho for Kinetic, ready but off (D15, M28): "Paid here, still open in Zoho" for a company that has read its Zoho Books, with the NVOCC booking's number. Switch zoho_open_list stays off
--      until Kinetic's own Zoho is connected; without Zoho rows nothing is shown. Kinetic's Zoho item number is the one in zoho_item_id_kinetic, which is where the reader of its own Zoho writes it.
--      Recording a payment in Zoho stays with RKS. Nothing here calls Zoho.
--      (2) The switches of this package go on at Kinetic. nv_freight_certificate, nv_icd_no_cfs and zoho_open_list stay off.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

create or replace function public._zoho_item_no(p_tenant uuid, p_rks text, p_kinetic text) returns text language sql stable security definer set search_path to 'public' as $$
  select case when public.kl_tenant(p_tenant) then coalesce(p_kinetic, p_rks) else p_rks end $$;
revoke all on function public._zoho_item_no(uuid, text, text) from public, anon, authenticated;
select pg_temp.swaps(3679, 'public._zoho_item_by_name(uuid,text)', 'z.zoho_item_id = i.zoho_item_id_rks', 'z.zoho_item_id = public._zoho_item_no(i.tenant_id, i.zoho_item_id_rks, i.zoho_item_id_kinetic)', 'and i.active and i.zoho_item_id_rks is not null', 'and i.active and public._zoho_item_no(i.tenant_id, i.zoho_item_id_rks, i.zoho_item_id_kinetic) is not null');
select pg_temp.swap(3679, 'public.rks_no_zoho_item(text[],uuid[])', 'x.zoho_item_id_rks is not null', 'public._zoho_item_no(x.tenant_id, x.zoho_item_id_rks, x.zoho_item_id_kinetic) is not null');
select pg_temp.swap(3679, 'public.invoice_check(uuid)', 'x.zoho_item_id_rks is not null', 'public._zoho_item_no(x.tenant_id, x.zoho_item_id_rks, x.zoho_item_id_kinetic) is not null');
select pg_temp.swaps(3679, 'public.zoho_open_but_paid()', 'not public._rks_tenant(v_t)', $b$not (public._rks_tenant(v_t) or public._kl_feature(v_t, 'zoho_open_list'))$b$, 's.ref::text', 'coalesce(s.ref, bk.booking_ref)::text',
  'left join public.ff_shipments s on s.id = i.ff_shipment_id', 'left join public.ff_shipments s on s.id = i.ff_shipment_id left join public.bookings bk on bk.id = i.booking_id');
insert into public.kl_settings (tenant_id, key, value, note)
select t.id, k, 'true', 'Payments and papers: ' || replace(k, '_', ' ') from public.tenants t, unnest(array['purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check']) k
 where t.company_kind = 'kinetic' on conflict (tenant_id, key) do update set value = 'true', updated_at = now();

insert into public._functions_before (migration, signature, body) values (3679, '(done)', 'select 1');
notify pgrst, 'reload schema';
