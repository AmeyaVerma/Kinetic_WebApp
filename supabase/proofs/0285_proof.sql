-- name: 0285_proof
begin;
create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean language sql stable as $$ select false $$;
update public.profiles set status = 'Active' where id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
create or replace function pg_temp.a8_gates() returns jsonb language sql as $g$ select $j$[
["appr.type.master_change.view","public.is_approver()"],
["appr.type.master_change.use","public.is_approver()"],
["appr.type.invoice_release.use","public.is_approver()"],
["settings.invoice_identity.view","public.has_sensitive('settings_invoice_identity')"],
["settings.invoice_identity.use","public.has_sensitive('settings_invoice_identity')"],
["settings.zoho.view","public.has_sensitive('settings_zoho')"],
["settings.export_log.view","public.auth_role() = 'admin'"],
["settings.option_lists.use","public.is_admin()"]
]$j$::jsonb $g$;

create or replace function pg_temp.a8_snap() returns jsonb language plpgsql as $f$
declare res jsonb := '{}'::jsonb; t text; n bigint; v boolean; g record; u record; q text; st text; gn text := quote_literal(gen_random_uuid()) || '::uuid'; mode_after boolean := coalesce(current_setting('a8.after', true), '') = '1'; gates jsonb := pg_temp.a8_gates();
 tabs text[] := array['approvals','identity_changes','zoho_connections','export_log','client_errors','email_queue','monthly_exports','maintenance_log','option_lists','restricted_lanes','security_settings'];
 wtabs text[] := array['option_lists','restricted_lanes','security_settings','approvals'];
 probes text[] := array[
  $q$select public.request_invoice_identity_change('{}'::jsonb,'x')$q$,
  $q$select public.bin_purge('invoice',GN,'x')$q$, $q$select public.bin_restore('invoice',GN)$q$, $q$select public.set_maintenance(false,null,null)$q$,
  $q$select public.close_period('x',current_date)$q$, $q$select public.reopen_period(GN,'x')$q$,
  $q$select public.decide_master_addition(GN,true,'x')$q$, $q$select public.decide_discount(GN,true,'x')$q$, $q$select public.apply_master_change(GN)$q$,
  $q$select public.approve_note(GN)$q$, $q$select public.decide_invoice_release(GN,true,'x')$q$, $q$select public.decide_agent_charge_change(GN,true,'x')$q$,
  $q$select public.decide_invoice_identity(GN,true,'x')$q$, $q$select public.decide_booking_close(GN,true,'x')$q$, $q$select public.decide_soa_no_carry(GN,true,'x')$q$,
  $q$select public.decide_vendor_bill_variance(GN,true,'x')$q$, $q$select public.apply_invoice_change(GN)$q$, $q$select * from public.bin_list()$q$];
 i int; aid uuid;
begin
  for u in select m.user_id, p.name, m.role, m.tenant_id, (t2.name ilike 'rks%') as rks from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t2 on t2.id = m.tenant_id where m.role not in ('customer','agent') loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    foreach t in array tabs loop
      execute format('select count(*) from public.%I', t) into n;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|count|' || t, n);
    end loop;
    if u.rks then
      for g in select e.ord, e.val ->> 0 as k, e.val ->> 1 as legacy from jsonb_array_elements(gates) with ordinality e(val, ord) loop
        if mode_after then execute 'select public.can(' || quote_literal(g.k) || ')' into v;
        else execute 'select coalesce(' || g.legacy || ', false)' into v; end if;
        res := res || jsonb_build_object(u.name || '|' || u.role || '|gate|' || lpad(g.ord::text, 2, '0') || '|' || g.k, coalesce(v, false));
      end loop;
    end if;
    foreach t in array wtabs loop
      begin
        execute format('update public.%I set id = id where id = (select id from public.%I limit 1)', t, t);
        get diagnostics n = row_count;
        st := case when n > 0 then 'writes' else 'no rows' end;
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        if sqlstate <> 'P0099' then st := 'denied ' || sqlstate; end if;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|write|' || t, st);
    end loop;
    begin
      insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload) values (u.tenant_id, 'master_change', 'x', 'x', 'x', 'zz probe', 'Pending', '{}'::jsonb) returning id into aid;
      update public.approvals set status = 'Approved' where id = aid;
      st := 'decided own request';
      raise exception 'probe' using errcode = 'P0099';
    exception when others then
      if sqlstate <> 'P0099' then st := 'refused ' || sqlstate; end if;
    end;
    res := res || jsonb_build_object(u.name || '|' || u.role || '|own request', st);
    for i in 1 .. array_length(probes, 1) loop
      q := replace(probes[i], 'GN', gn);
      begin
        execute q;
        st := 'ran';
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        st := case sqlstate when 'P0099' then 'passed' when '42501' then 'denied' else 'passed gate (' || sqlstate || ')' end;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|rpc|' || lpad(i::text, 2, '0') || '|' || substr(probes[i], 8, 30), st);
    end loop;
    execute 'reset role';
  end loop;
  return res;
end $f$;
select set_config('a8.before', pg_temp.a8_snap()::text, true);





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

select public._a8_repol('approvals', 'rks_approvals_read', '( SELECT is_approver() AS is_approver)', '( SELECT public.appr_view(entity_type, public.is_approver()) AS appr_view)');
select public._a8_repol('approvals', 'rks_approvals_update', '( SELECT is_approver() AS is_approver)', '( SELECT public.appr_use(entity_type, public.is_approver()) AS appr_use)');

select public._a8_patch('public.guard_approval_decision()'::regprocedure,
  $p$if not public.is_approver() then raise exception 'Only an Admin or an Approver can decide an approval.'$p$,
  $p$if not public.appr_use(old.entity_type, public.is_approver()) then raise exception 'Only an Admin or someone allowed to decide this kind of request can decide it.'$p$);
select public._a8_patch('public.guard_approval_decision()'::regprocedure,
  $p$and not (public.auth_role() = 'admin' and old.entity_type not in ('agent_charges', 'soa_reopen', 'soa_no_carry'))$p$,
  $p$and not (public.auth_role() = 'admin' and old.entity_type not in ('agent_charges', 'soa_reopen', 'soa_no_carry') and not public.is_rks_tenant(old.tenant_id))$p$);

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

select public._a8_patch('public.request_invoice_identity_change(jsonb,text)'::regprocedure,
  $p$if public.auth_role() not in ('finance', 'admin') then raise$p$,
  $p$if not public.acc_gate('settings.invoice_identity.use', public.auth_role() in ('finance', 'admin')) then raise$p$);
select public._a8_repol('identity_changes', 'identity changes sensitive fields', '( SELECT has_sensitive(''settings_invoice_identity''::text) AS has_sensitive)',
  '( SELECT public.acc_gate(''settings.invoice_identity.view''::text, public.has_sensitive(''settings_invoice_identity''::text)) AS acc_gate)');
select public._a8_repol('zoho_connections', 'read zoho_connections', '( SELECT has_sensitive(''settings_zoho''::text) AS has_sensitive)',
  '( SELECT public.acc_gate(''settings.zoho.view''::text, public.has_sensitive(''settings_zoho''::text)) AS acc_gate)');
select public._a8_repol('zoho_mappings', 'read zoho_mappings', '( SELECT has_sensitive(''settings_zoho''::text) AS has_sensitive)',
  '( SELECT public.acc_gate(''settings.zoho.view''::text, public.has_sensitive(''settings_zoho''::text)) AS acc_gate)');
select public._a8_repol('option_lists', 'admin writes option_lists', '( SELECT is_admin() AS is_admin)', '( SELECT public.acc_gate(''settings.option_lists.use''::text, public.is_admin()) AS acc_gate)');
select public._a8_repol('restricted_lanes', 'admin write restricted_lanes', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.restricted_lanes.use''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('security_settings', 'admin write security settings', '( SELECT is_admin() AS is_admin)', '( SELECT public.acc_gate(''settings.security_policy.use''::text, public.is_admin()) AS acc_gate)');
select public._a8_repol('export_log', 'admin read export log', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.export_log.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('client_errors', 'admin read errors', '( SELECT is_admin() AS is_admin)', '( SELECT public.acc_gate(''settings.error_log.view''::text, public.is_admin()) AS acc_gate)');
select public._a8_repol('email_queue', 'admin reads email queue', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.safety_email.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('monthly_exports', 'admin reads monthly exports', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.safety_export.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_repol('maintenance_log', 'maintenance log admin read', '(( SELECT auth_role() AS auth_role) = ''admin''::text)', '( SELECT public.acc_gate(''settings.maintenance.view''::text, ((SELECT public.auth_role()) = ''admin'')) AS acc_gate)');
select public._a8_patch('public.set_maintenance(boolean,text,timestamptz)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.maintenance.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.bin_purge(text,uuid,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_bin.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.bin_restore(text,uuid)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_bin.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.bin_list()'::regprocedure, $p$where public.auth_role() = 'admin' order by deleted_at desc$p$, $p$where public.acc_gate('settings.safety_bin.view', public.auth_role() = 'admin') order by deleted_at desc$p$);
select public._a8_patch('public.close_period(text,date)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_close.use', public.auth_role() = 'admin') then raise$p$);
select public._a8_patch('public.reopen_period(uuid,text)'::regprocedure, $p$if public.auth_role() <> 'admin' then raise$p$, $p$if not public.acc_gate('settings.safety_close.use', public.auth_role() = 'admin') then raise$p$);

drop function public._a8_patch(regprocedure, text, text);
drop function public._a8_repol(text, text, text, text);


select set_config('a8.after', '1', true);
do $$
declare b jsonb := current_setting('a8.before')::jsonb; a jsonb := pg_temp.a8_snap(); k text; out text := ''; nd int := 0; nk int := 0;
begin
  for k in select jsonb_object_keys(b) order by 1 loop
    nk := nk + 1;
    if (b -> k) is distinct from (a -> k) then nd := nd + 1; out := out || E'\n' || format('%s: old %s / new %s', k, b ->> k, a ->> k); end if;
  end loop;
  raise exception 'ROLLBACK_RESULT: compared=% differences=% %', nk, nd, out;
end $$;
