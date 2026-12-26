-- 3332 (RKS audit, 25 Dec 2026): who can read what. Items F25, F27, F29, F33, F34, F42, F43, F44, F46, and the rest of F30.
-- F25: only a fixed list of documents can be shown on the customer portal: HBL, HBL draft, arrival notice, DO, freight certificate and our own two invoices.
--      The database refuses the rest and never lists them, whatever was marked before.
-- F27: a customer login reads none of the staff lists (BL checker, voyages, the access list). An Operations or Viewer login sees no invoices, no statement and
--      no money documents.
-- F29: staff get a booking's saved copies without the money fields.
-- F33: container types and the access history are read only for the open company.
-- F34: each company reads only its own error log.
-- F42: the company security settings, minimum margin included, are read by Admins; a staff login gets only the three switches its own screens need.
-- F43: a comment is read (and written) only by someone who can open the record it is on. Comments on records that no longer exist are not shown.
-- F44: agent files need the agent documents (or agreement) box.
-- F46 (Siddharth: "Line only"): customers see the shipping line but not the MBL number, in the portal and on the customer sheet, and no credit limit or sales
--      person. RKS only; Kinetic's sheet and profile are unchanged.
-- F30: credit limits are not used at RKS, so a saved limit no longer holds a customer's booking or invoice (one customer had 0 saved, which held everything).

-- F25 and F27
create or replace function public._rks_portal_slot_ok(p_slot text) returns boolean language sql immutable set search_path to 'public' as $$
  select coalesce(p_slot in ('HBL', 'HBL_DRAFT', 'CAN', 'DO', 'FREIGHT_CERT', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV'), false)
$$;
-- what this portal login may open: money documents only for the Admin and Accounts roles
create or replace function public._rks_portal_slot_mine(p_slot text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public._rks_portal_slot_ok(p_slot) and (p_slot not in ('FREIGHT_CERT', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV') or public.portal_role_can('accounts'))
$$;
revoke all on function public._rks_portal_slot_mine(text) from public, anon, authenticated;
create or replace function public.tg_ff_doc_portal_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.visible_to_portal and not public._rks_portal_slot_ok(new.slot) then
    raise exception 'This document is internal and is never shown on the portal. Only the HBL, HBL draft, arrival notice, DO, freight certificate and our own invoices can be.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
revoke all on function public.tg_ff_doc_portal_guard() from public, anon, authenticated;
create or replace trigger ac_doc_portal_guard before insert or update of visible_to_portal, slot on public.ff_doc_files for each row when (new.visible_to_portal) execute function public.tg_ff_doc_portal_guard();

-- F29
create or replace function public._strip_money(p jsonb) returns jsonb language sql immutable set search_path to 'public' as $$
  select case when jsonb_typeof(p) = 'object' then
    coalesce((select jsonb_object_agg(k, v) from jsonb_each(p) e(k, v) where k !~* '(sell|buy|rebate|margin|profit|cost|commission|sales_owner)'), '{}'::jsonb) else p end
$$;

-- F43
create or replace function public.comment_ok(p_table text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and not public._portal_fenced() and case p_table
    when 'ff_shipments' then public.is_admin() or (public.can_read_ff() and public.can('rb.comments.view'))
    when 'bookings' then public.can_read_nvocc()
    when 'invoices' then public.can_read_invoices()
    else public.is_admin() end
$$;
revoke all on function public.comment_ok(text) from public, anon;
grant execute on function public.comment_ok(text) to authenticated, service_role;
drop policy if exists "staff read comments" on public.record_comments;
create policy "staff read comments" on public.record_comments for select to authenticated using (
  tenant_id = (select public.auth_tenant_id()) and public.comment_ok(table_name)
  and case table_name when 'ff_shipments' then exists (select 1 from public.ff_shipments s where s.id = record_id)
                      when 'invoices' then exists (select 1 from public.invoices i where i.id = record_id) else true end);
drop policy if exists "comment files follow the record" on storage.objects;
create policy "comment files follow the record" on storage.objects as restrictive for select to authenticated using (
  bucket_id <> 'comment-files' or public.comment_ok((storage.foldername(name))[2]));

do $x$
declare e text[]; d text; f text; done text[] := '{}';
begin
  perform set_config('check_function_bodies', 'off', true);
  foreach e slice 1 in array array[
    array['public.set_ff_doc_portal(uuid,boolean)', $a$  if p_visible and f.slot = 'JOB_ORDER' then raise exception 'A Job order is internal and is never shown on the portal.' using errcode = 'restrict_violation'; end if;$a$,
          $b$  if p_visible and not public._rks_portal_slot_ok(f.slot) then raise exception 'This document is internal and is never shown on the portal. Only the HBL, HBL draft, arrival notice, DO, freight certificate and our own invoices can be.' using errcode = 'restrict_violation'; end if;$b$],
    array['public.rks_portal_documents()', $a$d.slot not in ('MBL', 'JOB_ORDER')$a$, $b$public._rks_portal_slot_mine(d.slot)$b$],
    array['public.rks_portal_shipment(text)', $a$d.slot not in ('MBL', 'JOB_ORDER')$a$, $b$public._rks_portal_slot_mine(d.slot)$b$],
    array['public.rks_portal_shipment(text)', $a$'vessel_name', f.vessel_name,$a$, $b$'line_name', f.line_name, 'vessel_name', f.vessel_name,$b$],
    array['public.rks_portal_invoices()', $a$   where public.rks_portal_party() is not null
$a$, $b$   where public.rks_portal_party() is not null and public.portal_role_can('accounts') -- 3332
$b$],
    array['public.rks_portal_statement(date,date)', $a$  if v_party is null then return null; end if;$a$, $b$  if v_party is null or not public.portal_role_can('accounts') then return null; end if; -- 3332$b$],
    array['public.rks_portal_detention()', $a$d.over_days, d.expected, d.currency$a$, $b$d.over_days, case when public.portal_role_can('accounts') then d.expected end, d.currency$b$],
    array['public.portal_profile()', $a$'creditLimit', coalesce(nullif(ca.credit_limit, 0), p.credit_limit_amount)$a$, $b$'creditLimit', case when not public.is_rks_tenant(v_t) then coalesce(nullif(ca.credit_limit, 0), p.credit_limit_amount) end$b$],
    array['public.portal_profile()', $a$'salesContact', coalesce(nullif(btrim(ca.sales_owner), ''), nullif(btrim(p.sales_person), ''))$a$, $b$'salesContact', case when not public.is_rks_tenant(v_t) then coalesce(nullif(btrim(ca.sales_owner), ''), nullif(btrim(p.sales_person), '')) end$b$],
    array['public.dsr_arrival_sheet(text,text)', $a$'mbl_no', x.mbl_no,$a$, $b$'mbl_no', case when not public.is_rks_tenant(v_t) then x.mbl_no end,$b$],
    array['public.dsr_customer_sheet(text)', $a$'mbl_no', x.mbl_no,$a$, $b$'mbl_no', case when not public.is_rks_tenant(v_t) then x.mbl_no end,$b$],
    array['public.record_history(text,uuid)', $a$a.changed_at, a.old_data, a.new_data$a$, $b$a.changed_at, case when public.is_admin() then a.old_data else public._strip_money(a.old_data) end, case when public.is_admin() then a.new_data else public._strip_money(a.new_data) end$b$],
    array['public.rks_booking_comments(uuid)', $a$  if not exists (select 1 from public.ff_shipments f$a$, $b$  if not public.comment_ok('ff_shipments') then return; end if; -- 3332
  if not exists (select 1 from public.ff_shipments f$b$],
    array['public.kl_booking_comments(uuid)', $a$  if not exists (select 1 from public.bookings b$a$, $b$  if not public.comment_ok('bookings') then return; end if; -- 3332
  if not exists (select 1 from public.bookings b$b$],
    array['public.add_record_comment(text,uuid,text,uuid[])', $a$  if p_table = 'ff_shipments' then select ref$a$, $b$  if not public.comment_ok(p_table) or (p_table = 'ff_shipments' and public.is_rks_tenant(v_ten) and not public.can('rb.comments.use')) then
    raise exception 'You do not have access to comment on this. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  end if;
  if p_table = 'ff_shipments' then select ref$b$],
    array['public.credit_position(uuid,uuid)', $a$  if ca.credit_limit is not null then$a$, $b$  if ca.credit_limit is not null and not public.is_rks_tenant(p_tenant) then -- 3332: RKS does not use credit limits$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3332: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
    if not e[1] = any (done) then done := done || e[1]; end if;
  end loop;
  perform set_config('check_function_bodies', 'on', true);
  foreach f in array done loop execute pg_get_functiondef(f::regprocedure); end loop;
end $x$;

-- F27: no direct reads of staff lists by a customer or agent login
do $x$
declare t text;
begin
  foreach t in array array['bl_sync_log', 'bl_profiles', 'bl_check_rules', 'bl_learned_places', 'bl_learn_runs', 'vessel_voyages', 'access_items', 'access_catalogue'] loop
    execute format('drop policy if exists "portal fence: no direct reads" on public.%I', t);
    execute format('create policy "portal fence: no direct reads" on public.%I as restrictive for select to authenticated using (not (select public._portal_fenced()))', t);
  end loop;
end $x$;

-- F42
drop policy if exists "signed-in read security settings" on public.security_settings;
create policy "signed-in read security settings" on public.security_settings for select to authenticated using (
  key in ('mfa_enforced', 'mfa_enforced_kinetic_admins', 'phone_notifications')
  or ((select public.is_admin()) and (key <> 'rks_min_margin_pct' or (select public.ff_rules_tenant(public.auth_tenant_id())))
      and (key not like 'require_otp:%' or key = 'require_otp:' || (select public.auth_tenant_id()))));

-- F34
drop policy if exists own_company_only on public.client_errors;
create policy own_company_only on public.client_errors as restrictive for select to authenticated using (tenant_id = (select public.auth_tenant_id()));

-- F33
drop policy if exists own_company_only on public.container_types;
create policy own_company_only on public.container_types as restrictive for select to authenticated using (tenant_id = (select public.auth_tenant_id()));
drop policy if exists own_company_only on public.access_log;
create policy own_company_only on public.access_log as restrictive for select to authenticated using (company_id = (select public.auth_tenant_id()));

-- F44
drop policy if exists "agent files follow the agent box" on storage.objects;
create policy "agent files follow the agent box" on storage.objects as restrictive for select to authenticated using (
  bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'agents'
  or (select public.is_admin() or public.can('agents.documents.view') or public.can('agents.agreement.view')));
