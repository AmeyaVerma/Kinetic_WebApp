-- 0314  KP7 step 1c: server functions stop naming roles.
-- (1) acc_gate(key, legacy) / acc_gate_any(keys, legacy) calls: the role-list "legacy" fallback is written as false (acc_gate ignores it already for both companies, which are on ticks).
-- (2) The remaining role tests become ticks / the 0312 helpers: bank_for_documents, dsr_import_rows (finance view), guard_invoice_item_request, nvocc_roll_cargo, nvocc_set_hold,
--     request_detention_waiver_release (detention.waive_request.use), request_note_approval x2 and set_note_reason (acc.invoice.credit_debit_note.use), rks_alerts, work_assign, work_members.
-- Proof (rolled back, all 14 logins, predicate old vs new): invoice-item guard and waiver rule identical; differences only where ticks and the old role disagreed:
--   Chitra (RKS documentation) and TEST management now count as finance in alerts / DSR import (they hold accounts ticks); TEST finance sees FF alerts; TEST kinetic_only (ops) may assign work (documents tick).
-- Left for step 3 on purpose (they define or validate the roles themselves): k1_stamp_sales_owner, legacy_matrix, member_add_precheck, member_add_finish, set_member_role, set_company_access,
--     set_sensitive_role_default, sensitive_effective, tab_default, tab_edit_default.

create or replace function public._kp7_legacy_false(p text) returns text language plpgsql as $$
declare outp text := ''; i int := 1; n int := length(p); m int; j int; depth int; sq int; lastc int;
begin
  if p is null then return null; end if;
  while i <= n loop
    m := (select min(x) from (select nullif(position('acc_gate(' in substr(p, i)), 0) x union all select nullif(position('acc_gate_any(' in substr(p, i)), 0)) s);
    if m is null then outp := outp || substr(p, i); exit; end if;
    m := i + m - 1;
    j := position('(' in substr(p, m)) + m - 1;
    outp := outp || substr(p, i, j - i + 1);
    depth := 1; sq := 0; lastc := null; i := j + 1;
    while i <= n and depth > 0 loop
      if substr(p, i, 1) = '(' then depth := depth + 1;
      elsif substr(p, i, 1) = ')' then depth := depth - 1;
      elsif substr(p, i, 1) = '[' then sq := sq + 1;
      elsif substr(p, i, 1) = ']' then sq := sq - 1;
      elsif substr(p, i, 1) = ',' and depth = 1 and sq = 0 then lastc := i;
      end if;
      i := i + 1;
    end loop;
    if lastc is null then outp := outp || substr(p, j + 1, i - j - 1); continue; end if;
    outp := outp || substr(p, j + 1, lastc - j) || ' false)';
  end loop;
  return outp;
end $$;

do $$
declare r record; d text; d2 text; pair text[]; n int := 0;
  step3 text[] := array['k1_stamp_sales_owner','legacy_matrix','member_add_precheck','member_add_finish','set_member_role','set_company_access','set_sensitive_role_default','sensitive_effective','tab_default','tab_edit_default',
                        'can_read_accounts','can_write_accounts','can_read_ff','can_write_ff','can_read_nvocc','can_write_nvocc','can_read_mnr','can_write_mnr','can_read_hr','can_write_hr','can_read_masters','can_write_masters','can_write_documents','is_staff','is_staff_writer'];
  pairs text[][] := array[
    ['bank_for_documents', 'public.auth_role() not in (''admin'', ''finance'', ''ops'', ''sales'', ''documentation'', ''management'')', 'not (public.can_read_ff() or public.can_read_accounts())'],
    ['dsr_import_rows', 'v_fin := v_role in (''admin'', ''finance'');', 'v_fin := public.can_read_accounts();'],
    ['guard_invoice_item_request', 'public.auth_role() in (''finance'', ''ops'', ''documentation'')', '(not public.is_admin() and (public.can_write_accounts() or public.can_write_documents()))'],
    ['nvocc_roll_cargo', 'public.auth_role() not in (''admin'', ''ops'', ''documentation'')', 'not (public.can_write_nvocc() or public.can_write_documents())'],
    ['nvocc_set_hold', 'public.auth_role() not in (''admin'', ''ops'', ''documentation'', ''sales'', ''finance'', ''management'')', 'not (public.can_write_nvocc() or public.can_write_documents() or public.can_read_accounts())'],
    ['request_detention_waiver_release', 'public.auth_role() not in (''admin'',''ops'',''documentation'',''finance'',''sales'')', 'not (public.is_admin() or public.can(''detention.waive_request.use'') or public.can_write_documents() or public.can_write_accounts() or public.can_write_ff())'],
    ['request_note_approval', 'public.auth_role() not in (''admin'', ''finance'')', 'not (public.is_admin() or public.can(''acc.invoice.credit_debit_note.use''))'],
    ['set_note_reason', 'public.auth_role() not in (''admin'', ''finance'')', 'not (public.is_admin() or public.can(''acc.invoice.credit_debit_note.use''))'],
    ['rks_alerts', 'v_fin := v_role in (''admin'',''finance''); v_ops := v_role in (''admin'',''ops'',''documentation'',''sales'',''management'');', 'v_fin := public.can_read_accounts(); v_ops := public.can_read_ff();'],
    ['work_assign', 'public.auth_role() not in (''admin'', ''documentation'')', 'not (public.is_admin() or public.can_write_documents())'],
    ['work_members', 'public.auth_role() not in (''admin'', ''documentation'')', 'not (public.is_admin() or public.can_write_documents())']
  ];
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
            and pg_get_functiondef(p.oid) ~ '''(ops|finance|sales|mnr|hr|documentation|management)''' and pg_get_functiondef(p.oid) ~ 'auth_role|v_role|p_role'
            and not (p.proname = any (step3)) loop
    d := pg_get_functiondef(r.oid);
    d2 := public._kp7_legacy_false(d);
    for i in 1 .. array_length(pairs, 1) loop
      if pairs[i][1] = r.proname then
        if position(pairs[i][2] in d2) = 0 then raise exception 'function % : expected text not found: %', r.proname, pairs[i][2]; end if;
        d2 := replace(d2, pairs[i][2], pairs[i][3]);
      end if;
    end loop;
    if d2 ~ '(auth_role\(\)|v_role|p_role)[^;\n]*''(ops|finance|sales|mnr|hr|documentation|management)''' then raise exception 'function % still names roles', r.proname; end if;
    if d2 <> d then execute d2; n := n + 1; end if;
  end loop;
  raise notice 'functions rewritten: %', n;
end $$;

drop function public._kp7_legacy_false(text);
