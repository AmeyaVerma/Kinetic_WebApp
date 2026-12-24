-- Undo 3342. The date ticks of Chitra and Dhananjay were there before and stay.
drop trigger if exists a01_guard_container_remove on public.ff_containers;
drop function if exists public.guard_container_remove();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3342 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3342;
drop function if exists public.can_set_container_dates();
delete from public.access_grants where granted_by = '3342: Siddharth, containers';
delete from public.access_grants where key = 'rb.container.repairs.use';
delete from public.access_catalogue where key = 'rb.container.repairs.use';
