-- A second run stops here and changes nothing; 3830_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3830 and signature = '(done)') then raise exception '3830 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3830 (26 Dec 2026): the customer portal rules start at Kinetic. After 3824, and only once the new web app is live: from here a House BL needs the customer's approval or the tick "Customer confirmed on mail".
-- It stops if the files before it have not all been run.
do $x$
declare v text; n int;
begin
  select string_agg(x.m::text, ', ' order by x.m) into v from unnest(array[3800, 3801, 3802, 3803, 3804, 3810, 3811, 3812, 3820, 3821, 3822, 3823, 3824]) x(m)
   where not exists (select 1 from public._functions_before b where b.migration = x.m and b.signature = '(done)');
  if v is not null then raise exception '3830: run these files first: %. Nothing was changed.', v; end if;
  select string_agg(p.proname, ', ' order by p.proname) into v from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc like '%-- stub 3810%';
  if v is not null then raise exception '3830: run 3820 to 3824 first. Still empty: %', v; end if;
  -- the values of now, as the lines that put them back (3830_undo.sql). portal_money_roles is on already where 3637 has run
  insert into public._functions_before (migration, signature, body)
  select 3830, 'kl_settings ' || s.key, format('update public.kl_settings set value = %L::jsonb, updated_by = %L where tenant_id = %L and key = %L', s.value, s.updated_by, s.tenant_id, s.key)
    from public.kl_settings s join public.tenants t on t.id = s.tenant_id where t.company_kind = 'kinetic' and s.key in ('portal_rules', 'portal_money_roles');
  update public.kl_settings s set value = 'true'::jsonb, updated_by = 'migration 3830' from public.tenants t where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key in ('portal_rules', 'portal_money_roles');
  get diagnostics n = row_count;
  if n <> 2 then raise exception '3830: expected 2 switches, found %', n; end if;
  -- Kinetic freight: an HBL or DO shown with the old button that does not pass the checks is taken back, as 3802 did at RKS
  perform public._portal_take_back_old(3830, t.id) from public.tenants t where t.company_kind = 'kinetic';
end $x$;
insert into public._functions_before (migration, signature, body) values (3830, '(done)', 'select 1');
notify pgrst, 'reload schema';
