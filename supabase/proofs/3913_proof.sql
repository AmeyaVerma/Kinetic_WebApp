-- Read only. Every row must say true.
select 'a cancelled job order does not hold its boxes' what, prosrc like '%j.cancelled_at is null limit 1%' and prosrc like '%already open in job order \%%' and prosrc like '%cannot be taken in on it%' ok from pg_proc where oid = 'public.cfs_container_before()'::regprocedure
union all select 'an Admin may decide their own note', prosrc like '%auth.uid() and not public.is_admin()%' from pg_proc where oid = 'public.cfs_note_before()'::regprocedure
union all select 'a deleted draft does not stop closing', prosrc like '%= ''draft'' and i.deleted_at is null%' from pg_proc where oid = 'public.cfs_jo_a_close_guard()'::regprocedure
union all select 'a cancelled job order comes back only while its boxes are free', prosrc like '%so this one stays cancelled%' from pg_proc where oid = 'public.cfs_jo_cancel_guard()'::regprocedure
union all select 'the four triggers are on', count(*) = 4 from pg_trigger t join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and t.tgenabled = 'O' and p.proname in ('cfs_container_before', 'cfs_note_before', 'cfs_jo_a_close_guard', 'cfs_jo_cancel_guard');
