-- Undo 3710: the seven switches off at Kinetic; the screens go back to the ones before. Nothing typed meanwhile is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
update public.kl_settings s set value = 'false'::jsonb, updated_by = 'migration 3620', updated_at = now()
 where s.key = any (array['my_work', 'delivery_orders', 'one_home', 'md_view', 'menu_fit', 'everything', 'search_more']) and public.kl_tenant(s.tenant_id);
delete from public._functions_before where migration = 3710;
