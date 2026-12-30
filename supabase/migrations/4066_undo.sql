-- Undo of 4066. Declarations that were removed stay removed; the list of them goes to _data_before_4066.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4066) then raise exception '4066 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4066 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop table if exists public._data_before_4066;
create table public._data_before_4066 as select * from public.tds_letters_removed;
alter table public._data_before_4066 enable row level security;
revoke all on public._data_before_4066 from public, anon, authenticated;
drop function public.remove_tds_letter(text, uuid, text), public._tds_letters_held(uuid, uuid, uuid, uuid);
drop table public.tds_letters_removed;
delete from public._functions_before where migration = 4066;
notify pgrst, 'reload schema';
