-- 0285 Access A8: Settings and Approvals run on can(key) (RKS). Kinetic keeps its old checks until its own switch.
-- APPROVALS: each approval type has its own View key (see the requests of that type) and Use key (approve or reject it). The queue read/update rules, the decision guard
-- on the approvals table and every decide_/apply_ function that was Admin-only or approver-only now ask the type's Use key. A person never decides their own request:
-- at RKS that now includes an Admin (the old guard let an Admin decide their own request for most types).
-- SETTINGS: invoice identity (change request and the sensitive-field read), Zoho connection reads, option lists, restricted lanes, security policy, export log, error log,
-- email jobs, monthly export, maintenance, Bin and Financial year close each need their own key. Anyone can still RAISE a request.
-- Apply as ONE transaction through execute_sql. Needs 0280 (acc_gate helpers).
begin;

create or replace function public.appr_use(p_type text, p_legacy boolean) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate('appr.type.' || p_type || '.use', p_legacy)
$$;
create or replace function public.appr_view(p_type text, p_legacy boolean) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate('appr.type.' || p_type || '.view', p_legacy)
$$;
revoke all on function public.appr_use(text, boolean), public.appr_view(text, boolean) from public, anon;
grant execute on function public.appr_use(text, boolean), public.appr_view(text, boolean) to authenticated;

create or replace function public._a8_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A8 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;
-- rewrite one piece of one policy (both USING and WITH CHECK)
create or replace function public._a8_repol(p_table text, p_policy text, p_old text, p_new text) returns void
language plpgsql as $$
declare r record; v_q text; v_w text;
begin
  select qual, with_check into r from pg_policies where schemaname = 'public' and tablename = p_table and policyname = p_policy;
  if not found then raise exception 'A8: policy % on % not found', p_policy, p_table; end if;
  v_q := replace(r.qual, p_old, p_new); v_w := replace(r.with_check, p_old, p_new);
  if v_q is not distinct from r.qual and v_w is not distinct from r.with_check then raise exception 'A8: nothing replaced in % on %', p_policy, p_table; end if;
  execute format('alter policy %I on public.%I %s %s', p_policy, p_table, case when r.qual is not null then 'using (' || v_q || ')' else '' end, case when r.with_check is not null then 'with check (' || v_w || ')' else '' end);
end $$;

-- ───────── Approvals: the queue ─────────
select public._a8_repol('approvals', 'rks_approvals_read', '( SELECT is_approver() AS is_approver)', '( SELECT public.appr_view(entity_type, public.is_approver()) AS appr_view)');
select public._a8_repol('approvals', 'rks_approvals_update', '( SELECT is_approver() AS is_approver)', '( SELECT public.appr_use(entity_type, public.is_approver()) AS appr_use)');

-- the decision guard: the type's Use key decides; at RKS nobody (Admin included) decides their own request
select public._a8_patch('public.guard_approval_decision()'::regprocedure,
  $p$if not public.is_approver() then raise exception 'Only an Admin or an Approver can decide an approval.'$p$,
  $p$if not public.appr_use(old.entity_type, public.is_approver()) then raise exception 'Only an Admin or someone allowed to decide this kind of request can decide it.'$p$);
select public._a8_patch('public.guard_approval_decision()'::regprocedure,
  $p$and not (public.auth_role() = 'admin' and old.entity_type not in ('agent_charges', 'soa_reopen', 'soa_no_carry'))$p$,
  $p$and not (public.auth_role() = 'admin' and old.entity_type not in ('agent_charges', 'soa_reopen', 'soa_no_carry') and not public.is_rks_tenant(old.tenant_id))$p$);

-- ───────── Approvals: the decision functions ─────────
select public._a8_patch('public.apply_master_change(uuid)'::regprocedure,
  $p$if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then raise$p$,
  $p$if not public.appr_use('master_change', (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver))) then raise$p$);
select public._a8_patch('public.apply_invoice_change(uuid)'::regprocedure,
  $p$if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then raise$p$,
  $p$if not public.appr_use('credit_note', (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver))) then raise$p$);
select public._a8_patch('public.decide_identity_change(uuid,boolean,text)'::regprocedure,
  $p$if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = c.tenant_id and m.is_approver)) then raise$p$,
  $p$if not public.appr_use('identity_change', (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = c.tenant_id and m.is_approver))) then raise$p$);
select public._a8_patch('public.decide_login_request(uuid,boolean,text)'::regprocedure,
  $p$if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = r.tenant_id and m.is_approver)) then raise$p$,
  $p$if not public.appr_use('portal_account', (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = r.tenant_id and m.is_approver))) then raise$p$);
select public._a8_patch('public.decide_vendor_bill_variance(uuid,boolean,text)'::regprocedure,
  $p$if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = b.tenant_id and m.is_approver)) then raise$p$,
  $p$if not public.appr_use('vendor_bill_variance', (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = b.tenant_id and m.is_approver))) then raise$p$);
select public._a8_patch('public.decide_agent_charge_change(uuid,boolean,text)'::regprocedure, $p$if not public.is_admin() then raise$p$, $p$if not public.appr_use('agent_charges', public.is_admin()) then raise$p$);
select public._a8_patch('public.decide_soa_no_carry(uuid,boolean,text)'::regprocedure, $p$if not public.is_admin() then raise$p$, $p$if not public.appr_use('soa_no_carry', public.is_admin()) then raise$p$);
select public._a8_patch('public.decide_booking_close(uuid,boolean,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.appr_use('booking_close', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.decide_booking_reopen(uuid,boolean,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.appr_use('booking_reopen', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.decide_invoice_identity(uuid,boolean,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.appr_use('invoice_identity', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.decide_master_addition(uuid,boolean,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.appr_use('master_addition', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.approve_note(uuid)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.appr_use('invoice_note', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.decide_discount(uuid,boolean,text)'::regprocedure, $p$if not public.is_approver() then raise$p$, $p$if not public.appr_use('discount', public.is_approver()) then raise$p$);
select public._a8_patch('public.decide_invoice_discount(uuid,boolean,text)'::regprocedure, $p$if not public.is_approver() then raise$p$, $p$if not public.appr_use('discount', public.is_approver()) then raise$p$);
select public._a8_patch('public.decide_invoice_release(uuid,boolean,text)'::regprocedure, $p$if not public.is_approver() then raise$p$, $p$if not public.appr_use('invoice_release', public.is_approver()) then raise$p$);

-- ───────── Settings ─────────
-- Invoice identity: who may ask for a change (it still goes to approval), and who sees the sensitive fields of the requests
select public._a8_patch('public.request_invoice_identity_change(jsonb,text)'::regprocedure,
  $p$if public.auth_role() not in ('finance', 'admin') then raise$p$,
  $p$if not public.acc_gate('settings.invoice_identity.use', public.auth_role() in ('finance', 'admin')) then raise$p$);
select public._a8_repol('identity_changes', 'identity changes sensitive fields', '( SELECT has_sensitive(''settings_invoice_identity''::text) AS has_sensitive)',
  '( SELECT public.acc_gate(''settings.invoice_identity.view''::text, public.has_sensitive(''settings_invoice_identity''::text)) AS acc_gate)');
-- Zoho connection reads
select public._a8_repol('zoho_connections', 'read zoho_connections', '( SELECT has_sensitive(''settings_zoho''::text) AS has_sensitive)',
  '( SELECT public.acc_gate(''settings.zoho.view''::text, public.has_sensitive(''settings_zoho''::text)) AS acc_gate)');
select public._a8_repol('zoho_mappings', 'read zoho_mappings', '( SELECT has_sensitive(''settings_zoho''::text) AS has_sensitive)',
  '( SELECT public.acc_gate(''settings.zoho.view''::text, public.has_sensitive(''settings_zoho''::text)) AS acc_gate)');
-- Admin-only settings tables
select public._a8_repol('option_lists', 'admin writes option_lists', '( SELECT is_admin() AS is_admin)', '( SELECT public.acc_gate(''settings.option_lists.use''::text, public.is_admin()) AS acc_gate)');
select public._a8_repol('restricted_lanes', 'admin write restricted_lanes', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.restricted_lanes.use''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('security_settings', 'admin write security settings', '( SELECT is_admin() AS is_admin)', '( SELECT public.acc_gate(''settings.security_policy.use''::text, public.is_admin()) AS acc_gate)');
select public._a8_repol('export_log', 'admin read export log', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.export_log.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('client_errors', 'admin read errors', '( SELECT is_admin() AS is_admin)', '( SELECT public.acc_gate(''settings.error_log.view''::text, public.is_admin()) AS acc_gate)');
select public._a8_repol('email_queue', 'admin reads email queue', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.safety_email.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('monthly_exports', 'admin reads monthly exports', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.safety_export.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('maintenance_log', 'maintenance log admin read', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.maintenance.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
-- Maintenance mode, Bin, Financial year close
select public._a8_patch('public.set_maintenance(boolean,text,timestamptz)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.maintenance.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.bin_purge(text,uuid,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_bin.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.bin_restore(text,uuid)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_bin.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.bin_list()'::regprocedure, $p$where public.auth_role() = 'admin' order by deleted_at desc$p$, $p$where public.acc_gate('settings.safety_bin.view', public.auth_role() = 'admin') order by deleted_at desc$p$);
select public._a8_patch('public.close_period(text,date)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_close.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.reopen_period(uuid,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_close.use', public.auth_role() = 'admin') then raise$p$);

drop function public._a8_patch(regprocedure, text, text);
drop function public._a8_repol(text, text, text, text);

commit;
