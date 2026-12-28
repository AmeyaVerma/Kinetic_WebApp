-- Undo 4018: only an Admin removes a container from a freight booking again. Containers already removed stay under "Removed".
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4018 and signature = '(done)') then raise exception '4018 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4018 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
update public.access_sets set keys = array_remove(keys, 'rb.container.remove.use') where 'rb.container.remove.use' = any (keys);
delete from public.access_grants where key = 'rb.container.remove.use';
delete from public.access_catalogue where key = 'rb.container.remove.use';
delete from public._functions_before where migration = 4018;
notify pgrst, 'reload schema';
