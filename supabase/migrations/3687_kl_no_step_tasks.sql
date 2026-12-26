-- A second run stops here and changes nothing; 3687_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3687 and signature = '(done)') then raise exception '3687 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3687 (C4): no automatic job from a ticked step at Kinetic once "My work today" is on there (switch my_work of the home package): that list already says whose step is next. Jobs already open stay.
-- To be run last of this block. Jobs open on the day, for a person to look at:
--   select w.what, s.ref, p.name, w.created_at from work_items w join ff_shipments s on s.id = w.ff_shipment_id join profiles p on p.id = w.assignee where w.ref_kind = 'lifecycle_step' and w.status = 'Open' and w.created_by is null;
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3687: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3687, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap('public.tg_task_from_step()', $a$new.skipped or public.is_rks_tenant(new.tenant_id) then$a$, $b$new.skipped or public.feature_on(new.tenant_id, 'my_work') then$b$);

insert into public._functions_before (migration, signature, body) values (3687, '(done)', 'select 1');
notify pgrst, 'reload schema';
