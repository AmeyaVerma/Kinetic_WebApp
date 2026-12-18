-- Undo 1284: remove exactly the Kinetic ticks 1284 added.
begin;
delete from public.access_grants g using public._fix_1284 f where g.tenant_id = f.tenant_id and g.user_id = f.user_id and g.key = f.key;
drop table public._fix_1284;
commit;
