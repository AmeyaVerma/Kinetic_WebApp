-- Undo 4035: the three functions and the default as they were. No record was changed by 4035 itself; step dates cleared by a later save stay cleared.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4035 and signature = '(done)') then raise exception '4035 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4035 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
alter table public.ff_containers alter column created_at set default now();
delete from public._functions_before where migration = 4035;
notify pgrst, 'reload schema';
