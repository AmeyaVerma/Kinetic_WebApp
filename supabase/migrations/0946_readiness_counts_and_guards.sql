-- 0946: two fixes to the go-live readiness checks (Bin and year close > Readiness), from the Rohit and Seema admin test.
-- Bug 10: "0 of 2 Admin and Staff users have 2FA" counted only people whose HOME company is this one (profiles.tenant_id),
--   while Users & Roles lists everyone with a membership here. The 2FA check now counts active Admin and Staff MEMBERS of this
--   company, the same people Users & Roles shows.
-- Bug 13: "Missing guard on: ID proof files, purchase invoices" looked for policy names and wording from 2024 that later
--   migrations renamed: the ID proof read policy is now "kyc files read admin or hr" (0178), and the purchase payments read
--   policy now goes through acc_gate('acc.payables.view', ...) (0281). The check now looks for a read policy that is not open to
--   everyone, under any name. The guards themselves are unchanged; run 0946_proof.sql to see them.
-- Patches public.readiness_checks() in place (pg_get_functiondef + replace), keeping 0228, 0229, 0315 and 0720. Safe to run twice.

do $do$
declare v_def text; v_new text;
  a_2fa constant text := 'from public.profiles p where p.tenant_id = v_ten and p.role in (''admin'', ''staff'') and coalesce(p.status, ''Active'') = ''Active''';
  b_2fa constant text := 'from public.profiles p where coalesce(p.status, ''Active'') = ''Active'' and exists (select 1 from public.memberships mm where mm.user_id = p.id and mm.tenant_id = v_ten and mm.role in (''admin'', ''staff''))';
  a_kyc constant text := 'tablename = ''objects'' and schemaname = ''storage'' and policyname = ''kyc files read admin'')';
  b_kyc constant text := 'tablename = ''objects'' and schemaname = ''storage'' and cmd in (''SELECT'', ''ALL'') and policyname ilike ''kyc files read%'' and coalesce(qual, ''true'') <> ''true'')';
  a_pp constant text := 'tablename = ''purchase_payments'' and schemaname = ''public'' and qual ilike ''%admin%'')';
  b_pp constant text := 'tablename = ''purchase_payments'' and schemaname = ''public'' and cmd in (''SELECT'', ''ALL'') and coalesce(qual, ''true'') <> ''true'' and (qual ilike ''%admin%'' or qual ilike ''%acc_gate%''))';
begin
  v_def := pg_get_functiondef('public.readiness_checks()'::regprocedure);
  v_new := v_def;
  if position(b_2fa in v_new) = 0 then
    if position(a_2fa in v_new) = 0 then raise exception '0946: the 2FA count in readiness_checks was not found; nothing changed'; end if;
    v_new := replace(v_new, a_2fa, b_2fa);
  end if;
  if position(b_kyc in v_new) = 0 then
    if position(a_kyc in v_new) = 0 then raise exception '0946: the ID proof guard check was not found; nothing changed'; end if;
    v_new := replace(v_new, a_kyc, b_kyc);
  end if;
  if position(b_pp in v_new) = 0 then
    if position(a_pp in v_new) = 0 then raise exception '0946: the purchase invoices guard check was not found; nothing changed'; end if;
    v_new := replace(v_new, a_pp, b_pp);
  end if;
  if v_new = v_def then raise notice '0946: already applied'; return; end if;
  execute v_new;
end $do$;
