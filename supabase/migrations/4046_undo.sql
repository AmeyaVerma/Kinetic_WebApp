-- Undo 4046: no House BLs on a debit note to an agent. Refused while a note has them, so nothing made is lost.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4046 and signature = '(done)') then raise exception '4046 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.agent_debit_notes where bls is not null) then raise exception 'Debit notes with House BLs exist. Nothing was changed: take the website back only, and keep the database.'; end if;
  for r in select body from public._functions_before where migration = 4046 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.agent_debit_note_bls(text, uuid), public._agent_note_bls(uuid, text, uuid);
alter table public.agent_debit_notes drop column bls;
delete from public._functions_before where migration = 4046;
notify pgrst, 'reload schema';
