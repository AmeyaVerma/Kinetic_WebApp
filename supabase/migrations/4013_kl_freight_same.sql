-- 4013 · Kinetic freight forwarding exactly as RKS (Siddharth, 28 Dec: "make kinetic's freight part exactly like rks's, the same"). What was still written for RKS only now asks
--   ff_rules_tenant (RKS, and Kinetic's freight), and where a rule sits on invoices, ff_rks_invoice (a freight invoice only). NVOCC, RKS and Fedrex answer as before.
-- Damage and repairs of a freight container can be saved; Admin deletes a wrong freight invoice as on RKS (same day, never sent, not in Zoho); the four RKS steps are on the Lifecycle
--   (customer has released the BL, release BL received, hold by agent, filed on Odex) and the export "Empty return" step is off; the tax invoice no longer waits for MBL, HBL, IGM no.
--   and arrival notice, unless an Admin chooses papers in Settings; finished freight bookings close by themselves; BLs are read and compared by the server; the line's charges are read.
-- Staff who have the Rates tab (customer rates; never the buy, which stays for Admins) and the bookings list on RKS have them here too.
-- Not touched: number series, seals and agents' local charges (Kinetic only), ICD free days from the port (decided 25 Dec), the KYC block (one switch for the whole company).
-- Undo: 4013_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4013 and signature = '(done)') then raise exception '4013 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '% is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4013, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

-- ---------- one word each: RKS becomes "a company with the RKS freight rules"
do $x$ declare r record; begin
  for r in select * from (values
    ('public.set_ff_container_repair(uuid,uuid,jsonb)', 1), ('public._rks_invoice_steps_resync(uuid)', 1), ('public.bl_auto_sync_apply(uuid,jsonb,uuid,uuid,jsonb,jsonb)', 1),
    ('public.record_doc_check(uuid,text,uuid[],boolean,jsonb)', 1), ('public.line_charges_list()', 1), ('public.rks_booking_line_invoices(uuid)', 1), ('public.work_members()', 2),
    ('public.purchase_doc_details_set(uuid,jsonb,boolean)', 1), ('public.ff_m6_keep_etd_eta()', 1), ('public.ff_recompute_lifecycle(uuid)', 1), ('public.tg_bl_check_confirmed()', 1),
    ('public.tg_bl_file_moved()', 1), ('public.booking_reuse_blockers(uuid)', 1), ('public.guard_ff_direct_fields()', 1),
    ('public.rks_warnings()', 1), ('public.rks_at_risk()', 3), ('public.rks_today_items()', 1), ('public.rks_booking_history_detail(uuid)', 1)) v(fn, n)
  loop perform pg_temp.swap(r.fn, 'public.is_rks_tenant(', 'public.ff_rules_tenant(', r.n); end loop;
end $x$;
select pg_temp.swap('public.bl_auto_sync_apply(uuid,jsonb,uuid,uuid,jsonb,jsonb)', 'Not an open RKS booking.', 'Not an open freight booking.');
select pg_temp.swap('public.tg_notification_group_repeats()', 'not public.is_rks_tenant(new.tenant_id)', $b$not (public.is_rks_tenant(new.tenant_id) or new.type = 'bl_check' and public.ff_rules_tenant(new.tenant_id))$b$);
select pg_temp.swap('public.tg_outbox_bl_check_once_a_day()', 'public.is_rks_tenant(', 'public.ff_rules_tenant(');
select pg_temp.swap('public.save_bl_check(uuid,jsonb,text)', 'if public.is_rks_tenant(f.tenant_id) then
    if coalesce', 'if public.ff_rules_tenant(f.tenant_id) then
    if coalesce');
select pg_temp.swap('public.system_check_line(text,uuid)', $a$if not public.is_rks_tenant(v_t) then return jsonb_build_object('line', null); end if; -- 1760: HBL draft line stays RKS only$a$, $b$if not public.ff_rules_tenant(v_t) then return jsonb_build_object('line', null); end if;$b$);
select pg_temp.swap('public.dsr_arrival_sheet(text,text)', 'case when not public.is_rks_tenant(v_t) then x.mbl_no end', 'case when not public.hide_mbl_rule(v_t) then x.mbl_no end');
select pg_temp.swap('public.rks_send_hbl_draft_to_portal(uuid)', 'if public.is_rks_tenant(v_t) then v_line', 'if public.ff_rules_tenant(v_t) then v_line');
select pg_temp.swap('public.reuse_booking(uuid,jsonb,text)', 'public.is_rks_tenant(s.tenant_id)', 'public.ff_rules_tenant(s.tenant_id)');
select pg_temp.swap('public.override_release(uuid,uuid,text)', 'public.is_rks_tenant(public.auth_tenant_id())', '(public.is_rks_tenant(public.auth_tenant_id()) or p_ff is not null and public.ff_rules_tenant(public.auth_tenant_id()))');

-- ---------- alerts of planned steps: as RKS (the link of an approval stays Kinetic's own)
select pg_temp.swap('public.rks_alerts()', 'not (v_rks and (s.optional or s.invoicing))', 'not (public.ff_rules_tenant(v_ten) and (s.optional or s.invoicing))', 4);
select pg_temp.swap('public.rks_alerts()', 'case when v_rks then p.d else', 'case when public.ff_rules_tenant(v_ten) then p.d else', 2);
select pg_temp.swap('public.rks_alerts()', 'having not v_rks or count(*)', 'having not public.ff_rules_tenant(v_ten) or count(*)');

-- ---------- Admin deletes a wrong freight invoice as on RKS
select pg_temp.swap('public.rks_admin_delete_invoice(uuid,text,text,boolean)', $a$if not public.is_rks_tenant(inv.tenant_id) then raise exception 'This Delete is for RKS invoices only.'$a$, $b$if not public.ff_rks_invoice(inv.tenant_id, inv.booking_id) then raise exception 'This Delete is for freight invoices only.'$b$);
select pg_temp.swap('public.rks_invoice_delete_preview(uuid)', $a$if not public.is_rks_tenant(inv.tenant_id) then raise exception 'This Delete is for RKS invoices only.'$a$, $b$if not public.ff_rks_invoice(inv.tenant_id, inv.booking_id) then raise exception 'This Delete is for freight invoices only.'$b$);
select pg_temp.swap('public._rks_tax_invoice_kept_why(uuid)', 'public.is_rks_tenant(i.tenant_id)', 'public.ff_rks_invoice(i.tenant_id, i.booking_id)');
select pg_temp.swap('public.guard_rks_deleted_invoice()', 'public.is_rks_tenant(new.tenant_id)', 'public.ff_rks_invoice(new.tenant_id, new.booking_id)');
select pg_temp.swap('public.guard_rks_receipt_deleted_invoice()', 'public.is_rks_tenant(i.tenant_id)', 'public.ff_rks_invoice(i.tenant_id, i.booking_id)');

-- ---------- papers before the tax invoice: none on a freight job, as on RKS, until an Admin chooses some (NVOCC keeps its list)
select pg_temp.swap('public._ff_docs_missing(uuid,uuid)', $a$case when s.booking_type in ('Export', 'Import') then$a$,
  $b$case when public.kl_tenant(s.tenant_id) and not exists (select 1 from public.docs_required d where d.tenant_id = s.tenant_id and d.booking_type = s.booking_type) then '{}'::text[] when s.booking_type in ('Export', 'Import') then$b$);

-- ---------- finished freight bookings close by themselves (NVOCC still waits for an Admin's yes)
select pg_temp.swap('public.rks_auto_close()', $a$public.auto_close_rule(s.tenant_id) and public._kl_feature(s.tenant_id, 'auto_close_on')$a$, 'public.auto_close_rule(s.tenant_id)');

-- ---------- BLs read by the server
insert into public._functions_before (migration, signature, body) select 4013, '(view) bl_auto_latest_files', pg_get_viewdef('public.bl_auto_latest_files'::regclass);
do $v$ declare d text := pg_get_viewdef('public.bl_auto_latest_files'::regclass); begin
  if (length(d) - length(replace(d, 'is_rks_tenant(', ''))) <> length('is_rks_tenant(') then raise exception 'bl_auto_latest_files is not as expected'; end if;
  execute 'create or replace view public.bl_auto_latest_files as ' || replace(d, 'is_rks_tenant(', 'ff_rules_tenant(');
end $v$;
alter policy "bl auto runs read" on public.bl_auto_runs using ((select public.ff_rules_tenant(public.auth_tenant_id())) and (select public.auth_role()) = 'admin');

-- ---------- the Lifecycle: the steps of RKS
insert into public.lifecycle_steps (tenant_id, direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field, phase)
select k.id, s.direction, s.seq, s.name, true, s.is_closing, s.mode, s.owner_role, s.code, s.num, s.kind, s.optional, s.doc_slots, s.invoicing, s.container_field, case when s.code = 'exp_cust_bl_released' then coalesce(s.phase, 6) else s.phase end -- RKS's own row has no phase
  from public.lifecycle_steps s join public.tenants r on r.id = s.tenant_id and r.portal_code = 'rks' join public.tenants k on k.portal_code = 'kinetic'
 where s.active and s.code in ('exp_cust_bl_released', 'imp_agent_hold', 'imp_obl_received', 'imp_odex_filing')
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = k.id and x.code = s.code and x.mode is not distinct from s.mode and x.direction = s.direction);
update public.lifecycle_steps s set active = false from public.tenants k where k.id = s.tenant_id and k.portal_code = 'kinetic' and s.code = 'exp_empty_return' and s.active;
insert into public._functions_before (migration, signature, body) select 4013, '(steps)', coalesce(string_agg(s.id::text, ','), '')
  from public.lifecycle_steps s join public.tenants k on k.id = s.tenant_id and k.portal_code = 'kinetic' where s.code in ('exp_cust_bl_released', 'imp_agent_hold', 'imp_obl_received', 'imp_odex_filing');

-- ---------- the Rates tab and the bookings list for the same people as on RKS
select pg_temp.swap('public.kl_money_key(text)', $a$or p_key like 'rb.rates%'$a$, $b$or p_key like 'rb.rates%' and p_key not in ('rb.rates.view', 'rb.rates.use', 'rb.rates.prefill.use')$b$);
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select k.id, g.user_id, g.key, '4013: as on RKS' from public.access_grants g join public.tenants r on r.id = g.tenant_id and r.portal_code = 'rks' join public.tenants k on k.portal_code = 'kinetic'
  join public.memberships m on m.tenant_id = k.id and m.user_id = g.user_id and m.role not in ('customer', 'agent') join public.profiles p on p.id = g.user_id and p.status = 'Active'
 where g.key in ('rb.rates.view', 'rb.rates.use', 'rb.rates.prefill.use', 'rb.invoicing.freight_sell.view', 'bookings.list.view', 'detention.page.view', 'detention.export.use', 'rep.exceptions.view') on conflict do nothing;
-- the ready sets follow, so "back to the set" does not take these away
insert into public._functions_before (migration, signature, body) select 4013, '(set) ' || name, array_to_string(keys, ',') from public.access_sets where company_kind = 'kinetic' and name in ('Documents', 'Accounts', 'Containers');
update public.access_sets a set keys = (select array_agg(distinct x order by x) from unnest(a.keys || n.keys) x)
  from (select case g.user_id when public._work_person(g.tenant_id, 'documents') then 'Documents' when public._work_person(g.tenant_id, 'accounts') then 'Accounts' when public._work_person(g.tenant_id, 'containers') then 'Containers' end as name, array_agg(g.key) as keys
          from public.access_grants g join public.access_catalogue c on c.key = g.key and not c.retired where g.granted_by = '4013: as on RKS' group by 1) n
 where a.company_kind = 'kinetic' and a.name = n.name;

-- the open Kinetic jobs count their steps again
select public.ff_recompute_lifecycle(f.id) from public.ff_shipments f join public.tenants k on k.id = f.tenant_id and k.portal_code = 'kinetic' where f.deleted_at is null and not coalesce(f.lc_closed, false);
insert into public._functions_before (migration, signature, body) values (4013, '(done)', '4013');
notify pgrst, 'reload schema';
