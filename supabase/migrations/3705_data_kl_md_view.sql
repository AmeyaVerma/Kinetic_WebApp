-- A second run stops here and changes nothing; 3705_undo.sql opens it again. Run as one transaction, after 3704.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3705 and signature = '(done)') then raise exception '3705 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3705 DATA, two people's Kinetic membership (E4: S7). Screens only: both stay Admins, and no RKS row is touched.
--   the managing director   has the simple view at Kinetic since 2806; no extra part.
--   the second Admin        gets the MD view at Kinetic (old value: simple_view false) with all three extra parts. Her RKS view stays off until the owner says so.
-- The old values are kept in _functions_before, so the undo puts back exactly what stood there.
insert into public._functions_before (migration, signature, body)
  select 3705, 'memberships ' || m.id, format('update public.memberships set simple_view = %L, md_parts = %L where id = %L', m.simple_view, m.md_parts, m.id)
    from public.memberships m join public.tenants t on t.id = m.tenant_id
   where m.user_id = '75e73303-a118-4169-a636-e74549d5e03e' and public.kl_tenant(t.id) and m.role = 'admin';
update public.memberships m set simple_view = true, md_parts = array['agents', 'nvocc', 'freight']
 where m.user_id = '75e73303-a118-4169-a636-e74549d5e03e' and public.kl_tenant(m.tenant_id) and m.role = 'admin';

insert into public._functions_before (migration, signature, body) values (3705, '(done)', 'select 1');
