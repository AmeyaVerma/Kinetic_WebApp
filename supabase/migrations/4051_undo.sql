-- Undo of 4051: a debit note to an agent can only be cancelled, not corrected. Notes corrected already stay as they are; it stops when there are any, because who changed them would be lost.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4051) then raise exception '4051 has not been run. Nothing was changed.'; end if;
  if exists (select 1 from public.agent_debit_notes where edited_at is not null) then raise exception 'Some debit notes were corrected already. Nothing was changed.'; end if;
  drop function public.agent_debit_note_edit(uuid, text, jsonb, jsonb);
  drop function public._agent_note_of(uuid, text, uuid, uuid, uuid, text, uuid);
  for r in select body from public._functions_before where migration = 4051 and signature like 'public.%' loop execute r.body; end loop;
  revoke all on function public._agent_note_of(uuid, text, uuid, uuid, uuid, text) from public, anon, authenticated;
end $u$;
alter table public.agent_debit_notes drop column edited_at, drop column edited_by_name;
delete from public._functions_before where migration = 4051;
notify pgrst, 'reload schema';
