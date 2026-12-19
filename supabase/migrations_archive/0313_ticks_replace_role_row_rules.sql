-- 0313  KP7 step 1b: row rules stop naming roles.
-- (1) Every acc_gate(key, legacy) / acc_gate_any(keys, legacy) inside a row rule had a role-list as its "legacy" fallback. Both companies are on ticks (ticks_tenant), so
--     acc_gate ignores that fallback already; it is now written as false, so the rule reads as ticks only. Same answer for everyone today.
-- (2) The other role tests become the tick helpers from 0312 or a tick key: bl register (ff or nvocc read), VGM (nvocc or documents write), employee KYC / employees / KYC files (hr.employees.view),
--     leave (hr.leave.view), DSR finance and period closes (accounts read/write), line space (nvocc write), incoterms / payment terms read (masters read), file uploads (documents/ff/accounts write),
--     FX proof files (home.fx_rate.view / .use), receipts files (accounts read / write).
-- Left as it is on purpose: "bookings / k1 sales see own bookings" (a Sales-only scope, goes with step 3 when the Staff role arrives).

create or replace function public._kp7_legacy_false(p text) returns text language plpgsql as $$
declare outp text := ''; i int := 1; n int := length(p); m int; j int; depth int; sq int; lastc int;
begin
  if p is null then return null; end if;
  while i <= n loop
    m := null;
    -- next acc_gate( or acc_gate_any(
    m := (select min(x) from (select nullif(position('acc_gate(' in substr(p, i)), 0) x union all select nullif(position('acc_gate_any(' in substr(p, i)), 0)) s);
    if m is null then outp := outp || substr(p, i); exit; end if;
    m := i + m - 1;
    j := position('(' in substr(p, m)) + m - 1;   -- the opening parenthesis of the call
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
    -- i is just past the closing parenthesis; the legacy argument runs from lastc+1 to i-2
    if lastc is null then raise exception 'acc_gate call without a second argument'; end if;
    outp := outp || substr(p, j + 1, lastc - j) || ' false)';
  end loop;
  return outp;
end $$;

do $$
declare r record; q text; w text; rep text; cmp text :=
  '\(\s*(\( SELECT auth_role\(\) AS auth_role\)|auth_role\(\))\s*=\s*(ANY \(ARRAY\[[^\]]*\]\)|''[a-z]+''::text)\)';
begin
  for r in select schemaname, tablename, policyname, qual, with_check from pg_policies
            where schemaname in ('public','storage') and (coalesce(qual,'')||coalesce(with_check,'')) ~ 'auth_role'
              and (coalesce(qual,'')||coalesce(with_check,'')) ~ '''(ops|finance|sales|mnr|hr|documentation|management)''' loop
    if r.tablename = 'bookings' and r.policyname = 'k1 sales see own bookings' then continue; end if;
    q := public._kp7_legacy_false(r.qual); w := public._kp7_legacy_false(r.with_check);
    rep := case
      when r.tablename = 'bl_number_register' then '(( SELECT (public.can_read_ff() OR public.can_read_nvocc())))'
      when r.tablename = 'booking_vgm' then '(( SELECT (public.can_write_nvocc() OR public.can_write_documents())))'
      when r.tablename in ('employee_kyc','employee_kyc_files','employees') or r.policyname = 'kyc files read admin or hr' then '(( SELECT (public.is_admin() OR public.can(''hr.employees.view''))))'
      when r.tablename = 'leave_requests' then '(( SELECT (public.is_admin() OR public.can(''hr.leave.view''))))'
      when r.tablename = 'ff_dsr_finance' and r.policyname like '%read%' then '(( SELECT public.can_read_accounts()))'
      when r.tablename = 'ff_dsr_finance' then '(( SELECT public.can_write_accounts()))'
      when r.tablename = 'line_space' then '(( SELECT public.can_write_nvocc()))'
      when r.tablename in ('master_incoterms','master_payment_terms') then '(( SELECT public.can_read_masters()))'
      when r.policyname = 'ff-doc-files insert' then '(( SELECT (public.can_write_documents() OR public.can_write_ff())))'
      when r.policyname = 'ff-doc-files insert purchase finance' then '(( SELECT public.can_write_accounts()))'
      when r.policyname = 'fx proof files read' then '(( SELECT public.can(''home.fx_rate.view'')))'
      when r.policyname = 'fx proof insert' then '(( SELECT public.can(''home.fx_rate.use'')))'
      when r.policyname = 'receipts files read only accounts' then '(( SELECT public.can_read_accounts()))'
      when r.policyname in ('receipts files insert','receipts files write only finance') then '(( SELECT public.can_write_accounts()))'
      when r.tablename in ('period_closes','period_carry_forward') then '(( SELECT public.can_read_accounts()))'
      else null end;
    if rep is not null then
      q := case when q is null then null else regexp_replace(q, cmp, replace(rep, '\', '\\'), 'g') end;
      w := case when w is null then null else regexp_replace(w, cmp, replace(rep, '\', '\\'), 'g') end;
    end if;
    -- a rule that still tests auth_role against named roles is a mistake in this script, not something to apply
    if coalesce(q,'') ~ '''(ops|finance|sales|mnr|hr|documentation|management)''' or coalesce(w,'') ~ '''(ops|finance|sales|mnr|hr|documentation|management)''' then
      raise exception 'row rule % / % still names roles', r.tablename, r.policyname;
    end if;
    if q is not distinct from r.qual and w is not distinct from r.with_check then raise exception 'row rule % / % unchanged', r.tablename, r.policyname; end if;
    execute format('alter policy %I on %I.%I%s%s', r.policyname, r.schemaname, r.tablename,
      case when q is not null then ' using (' || q || ')' else '' end,
      case when w is not null then ' with check (' || w || ')' else '' end);
  end loop;
end $$;

drop function public._kp7_legacy_false(text);
