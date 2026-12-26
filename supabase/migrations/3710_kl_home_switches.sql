-- A second run stops here and changes nothing; 3710_undo.sql opens it again. Run as one transaction, last of 3700 to 3719 and only once the new screens are on the site.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3710 and signature = '(done)') then raise exception '3710 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3710 Kinetic's switches for Home, My work, Delivery orders, the MD view, the menu, Everything and the top search. RKS has them always; Fedrex has no rows, so nothing opens there.
insert into public.kl_settings (tenant_id, key, value, updated_by)
  select t.id, k.key, 'true'::jsonb, 'SQL 3710' from public.tenants t cross join unnest(array['my_work', 'delivery_orders', 'one_home', 'md_view', 'menu_fit', 'everything', 'search_more']) k(key)
   where public.kl_tenant(t.id)
on conflict (tenant_id, key) do update set value = 'true'::jsonb, updated_by = 'SQL 3710', updated_at = now();

insert into public._functions_before (migration, signature, body) values (3710, '(done)', 'select 1');
