-- undo 3332
do $x$
declare e text[]; d text; f text; done text[] := '{}';
begin
  perform set_config('check_function_bodies', 'off', true);
  foreach e slice 1 in array array[
    array['public.credit_position(uuid,uuid)', $b$  if ca.credit_limit is not null and not public.is_rks_tenant(p_tenant) then -- 3332: RKS does not use credit limits$b$, $a$  if ca.credit_limit is not null then$a$],
    array['public.add_record_comment(text,uuid,text,uuid[])', $b$  if not public.comment_ok(p_table) or (p_table = 'ff_shipments' and public.is_rks_tenant(v_ten) and not public.can('rb.comments.use')) then
    raise exception 'You do not have access to comment on this. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  end if;
  if p_table = 'ff_shipments' then select ref$b$, $a$  if p_table = 'ff_shipments' then select ref$a$],
    array['public.kl_booking_comments(uuid)', $b$  if not public.comment_ok('bookings') then return; end if; -- 3332
  if not exists (select 1 from public.bookings b$b$, $a$  if not exists (select 1 from public.bookings b$a$],
    array['public.rks_booking_comments(uuid)', $b$  if not public.comment_ok('ff_shipments') then return; end if; -- 3332
  if not exists (select 1 from public.ff_shipments f$b$, $a$  if not exists (select 1 from public.ff_shipments f$a$],
    array['public.record_history(text,uuid)', $b$a.changed_at, case when public.is_admin() then a.old_data else public._strip_money(a.old_data) end, case when public.is_admin() then a.new_data else public._strip_money(a.new_data) end$b$, $a$a.changed_at, a.old_data, a.new_data$a$],
    array['public.dsr_customer_sheet(text)', $b$'mbl_no', case when not public.is_rks_tenant(v_t) then x.mbl_no end,$b$, $a$'mbl_no', x.mbl_no,$a$],
    array['public.dsr_arrival_sheet(text,text)', $b$'mbl_no', case when not public.is_rks_tenant(v_t) then x.mbl_no end,$b$, $a$'mbl_no', x.mbl_no,$a$],
    array['public.portal_profile()', $b$'salesContact', case when not public.is_rks_tenant(v_t) then coalesce(nullif(btrim(ca.sales_owner), ''), nullif(btrim(p.sales_person), '')) end$b$, $a$'salesContact', coalesce(nullif(btrim(ca.sales_owner), ''), nullif(btrim(p.sales_person), ''))$a$],
    array['public.portal_profile()', $b$'creditLimit', case when not public.is_rks_tenant(v_t) then coalesce(nullif(ca.credit_limit, 0), p.credit_limit_amount) end$b$, $a$'creditLimit', coalesce(nullif(ca.credit_limit, 0), p.credit_limit_amount)$a$],
    array['public.rks_portal_detention()', $b$d.over_days, case when public.portal_role_can('accounts') then d.expected end, d.currency$b$, $a$d.over_days, d.expected, d.currency$a$],
    array['public.rks_portal_statement(date,date)', $b$  if v_party is null or not public.portal_role_can('accounts') then return null; end if; -- 3332$b$, $a$  if v_party is null then return null; end if;$a$],
    array['public.rks_portal_invoices()', $b$   where public.rks_portal_party() is not null and public.portal_role_can('accounts') -- 3332
$b$, $a$   where public.rks_portal_party() is not null
$a$],
    array['public.rks_portal_shipment(text)', $b$'line_name', f.line_name, 'vessel_name', f.vessel_name,$b$, $a$'vessel_name', f.vessel_name,$a$],
    array['public.rks_portal_shipment(text)', $b$public._rks_portal_slot_mine(d.slot)$b$, $a$d.slot not in ('MBL', 'JOB_ORDER')$a$],
    array['public.rks_portal_documents()', $b$public._rks_portal_slot_mine(d.slot)$b$, $a$d.slot not in ('MBL', 'JOB_ORDER')$a$],
    array['public.set_ff_doc_portal(uuid,boolean)', $b$  if p_visible and not public._rks_portal_slot_ok(f.slot) then raise exception 'This document is internal and is never shown on the portal. Only the HBL, HBL draft, arrival notice, DO, freight certificate and our own invoices can be.' using errcode = 'restrict_violation'; end if;$b$, $a$  if p_visible and f.slot = 'JOB_ORDER' then raise exception 'A Job order is internal and is never shown on the portal.' using errcode = 'restrict_violation'; end if;$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
    if not e[1] = any (done) then done := done || e[1]; end if;
  end loop;
  perform set_config('check_function_bodies', 'on', true);
  foreach f in array done loop execute pg_get_functiondef(f::regprocedure); end loop;
end $x$;
drop policy if exists "comment files follow the record" on storage.objects;
drop policy if exists "agent files follow the agent box" on storage.objects;
drop policy if exists "staff read comments" on public.record_comments;
create policy "staff read comments" on public.record_comments for select to authenticated using (
  (tenant_id = (select public.auth_tenant_id())) and ((select public.auth_role()) <> all (array['customer', 'agent'])));
drop function if exists public.comment_ok(text);
drop trigger if exists ac_doc_portal_guard on public.ff_doc_files;
drop function if exists public.tg_ff_doc_portal_guard();
drop function if exists public._rks_portal_slot_mine(text);
drop function if exists public._rks_portal_slot_ok(text);
drop function if exists public._strip_money(jsonb);
do $x$
declare t text;
begin
  foreach t in array array['bl_sync_log', 'bl_profiles', 'bl_check_rules', 'bl_learned_places', 'bl_learn_runs', 'vessel_voyages', 'access_items', 'access_catalogue'] loop
    execute format('drop policy if exists "portal fence: no direct reads" on public.%I', t);
  end loop;
end $x$;
drop policy if exists "signed-in read security settings" on public.security_settings;
create policy "signed-in read security settings" on public.security_settings for select to authenticated using (true);
drop policy if exists own_company_only on public.client_errors;
drop policy if exists own_company_only on public.container_types;
drop policy if exists own_company_only on public.access_log;
