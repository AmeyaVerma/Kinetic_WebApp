-- A second run stops here and changes nothing; 3691_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3691 and signature = '(done)') then raise exception '3691 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3691 (C7): Settings, Logs, Activity knows NVOCC: bookings, BLs, pickup orders, DOs, container dates, releases, papers and lifecycle stand in their group with the booking number and a link to it, in the
-- same words as the booking's own History (_kl_change_lines, 3690), and the search finds an NVOCC booking number, a House BL and a container. Bills, payments, bank matches, rebate notes, slot costs and
-- settlements stand under invoices. Admins only, as before. For RKS nothing else changes: it has no NVOCC records.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3691: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3691, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
create or replace function public._nv_activity_group(p_table text) returns text language sql immutable set search_path to 'public' as $function$
  select case when p_table in ('bookings', 'booking_milestones', 'release_overrides', 'kl_rollovers', 'kl_customs_holds', 'kl_agent_collections') then 'booking' when p_table in ('container_activity_marks', 'booking_containers', 'container_events') then 'containers'
    when p_table in ('bls', 'bl_versions', 'bl_amendments', 'cro_documents', 'kl_delivery_orders', 'kl_do_checks', 'kl_bl_surrenders', 'booking_documents') then 'documents'
    when p_table in ('booking_charges', 'kl_booking_slot_costs', 'kl_slot_rates', 'vendor_bills', 'vendor_bill_lines', 'purchase_payments', 'bank_txn_links', 'zoho_bank_matches', 'sales_purchase_docs', 'sales_purchase_links', 'soa_rebate_invoices', 'agent_statement_payments', 'kl_settlements', 'kl_settlement_lines', 'kl_settlement_payments', 'kl_port_invoices', 'kl_port_invoice_lines') then 'invoices' end $function$;
-- the bookings, BLs and containers a typed text means
create or replace function public._nv_find(p_tenant uuid, p_like text) returns uuid[] language sql stable security definer set search_path to 'public' as $function$
  select coalesce(array_agg(distinct x.id), '{}') from (
    (select b.id from public.bookings b where b.tenant_id = p_tenant and b.module = 'nvocc' and (b.booking_ref ilike p_like or b.hbl_no ilike p_like) limit 50)
    union all (select l.booking_id from public.bls l where l.tenant_id = p_tenant and l.bl_number ilike p_like limit 50)
    union all (select c.booking_id from public.booking_containers c join public.containers k on k.id = c.container_id where c.tenant_id = p_tenant and k.container_no ilike p_like limit 50)) x where x.id is not null $function$;
revoke all on function public._nv_activity_group(text), public._nv_find(uuid, text) from public, anon, authenticated;

select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$v_stop boolean := false; v_name text;$a$, $b$v_stop boolean := false; v_name text; v_nv uuid[] := '{}'; v_nvt text[] := '{}'; v_bk uuid; v_nvon boolean := public.kl_tenant(public.auth_tenant_id()) and public.feature_on(public.auth_tenant_id(), 'nv_history');$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$    if cardinality(v_ids) = 0 then return; end if;$a$, $b$    if v_nvon then v_nv := public._nv_find(v_t, v_like); v_nvt := v_nv::text[]; v_ids := v_ids || v_nv || array(select i.id from public.invoices i where i.tenant_id = v_t and i.booking_id = any (v_nv)); end if;
    if cardinality(v_ids) = 0 then return; end if;$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$not (l.table_name = any (skip)) and (v_ids is null or l.record_id = any (v_ids))$a$, $b$(not (l.table_name = any (skip)) or v_nvon and l.table_name = 'container_activity_marks') and not (v_nvon and l.table_name in ('bl_versions', 'bl_state')) and (v_ids is null or l.record_id = any (v_ids) or cardinality(v_nv) > 0 and coalesce(l.new_data, l.old_data) ->> 'booking_id' = any (v_nvt) and public._nv_activity_group(l.table_name) is not null)$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$       and case coalesce(p_kind, '') when '' then true$a$, $b$       and case case when coalesce(p_kind, '') <> '' and public._nv_activity_group(l.table_name) is not null then 'nv' else coalesce(p_kind, '') end when 'nv' then p_kind = public._nv_activity_group(l.table_name) when '' then true$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$v_link := '/freight/' || v_ff; end if; end if;$a$, $b$v_link := '/freight/' || v_ff; end if; end if;
    if v_nvon and v_ff is null then
      v_bk := case when a.table_name = 'bookings' then a.record_id else public.try_uuid(coalesce(d ->> 'booking_id', d ->> 'returned_on_booking_id')) end;
      if v_bk is not null then select b.booking_ref into v_ref from public.bookings b where b.id = v_bk and b.tenant_id = v_t and b.module = 'nvocc'; if v_ref is not null then v_link := '/nvocc/' || v_bk; end if; end if;
    end if;$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$when a.table_name = 'soa_months' then 'Agent SOA'$a$, $b$when a.table_name = 'soa_months' then 'Agent SOA' when a.table_name = 'bookings' then 'Booking' when a.table_name = 'bls' then 'BL' when a.table_name = 'cro_documents' then 'CRO' when a.table_name = 'kl_delivery_orders' then 'DO' when a.table_name = 'kl_do_checks' then 'DO' when a.table_name = 'container_activity_marks' then 'Container'
      when a.table_name = 'booking_containers' then 'Container' when a.table_name = 'container_events' then 'Container' when a.table_name = 'booking_milestones' then 'Lifecycle' when a.table_name = 'booking_documents' then 'Document' when a.table_name = 'release_overrides' then 'Release' when a.table_name = 'kl_agent_collections' then 'Agent has collected' when a.table_name = 'kl_booking_slot_costs' then 'Slot cost'$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$'/freight/' || v_ff || '?tab=invoicing&invoice=' || a.record_id else$a$, $b$'/freight/' || v_ff || '?tab=invoicing&invoice=' || a.record_id when v_link like '/nvocc/%' then v_link || '?tab=invoicing' else$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$      union all select coalesce(nullif(d ->> 'container_no', '') || ': ', '') || x.what, x.before, x.after from public._ff_container_changes(o, n) x where a.table_name = 'ff_containers'$a$, $b$      union all select coalesce(nullif(d ->> 'container_no', '') || ': ', '') || x.what, x.before, x.after from public._ff_container_changes(o, n) x where a.table_name = 'ff_containers'
      union all select x.what, x.before, x.after from public._kl_change_lines(a.table_name, a.action, o, n) x where v_nvon and a.table_name = any (own)$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$'access_grants', 'record_comments') and a.action <> 'UPDATE'$a$, $b$'access_grants', 'record_comments') and not (v_nvon and a.table_name = any (own)) and a.action <> 'UPDATE'$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$'access_grants', 'record_comments') and f.key !~ noise$a$, $b$'access_grants', 'record_comments') and not (v_nvon and a.table_name = any (own)) and f.key !~ noise$b$);
select pg_temp.swap('public.rks_activity(date,date,uuid,text,text,boolean,timestamptz,integer)', $a$  inv constant jsonb :=$a$, $b$  own constant text[] := array['bookings', 'bls', 'cro_documents', 'kl_delivery_orders', 'kl_customs_holds', 'release_overrides', 'kl_do_checks', 'kl_agent_collections', 'kl_rollovers', 'kl_bl_surrenders', 'bl_amendments', 'booking_documents', 'booking_milestones', 'container_activity_marks'];
  inv constant jsonb :=$b$);

insert into public._functions_before (migration, signature, body) values (3691, '(done)', 'select 1');
notify pgrst, 'reload schema';
