-- Undo of 4050: every shipment of the agent is offered again, also one that is on a debit note.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4050) then raise exception '4050 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4050 and signature like 'public.%' loop execute r.body; end loop;
end $u$;
drop function public._agent_note_of(uuid, text, uuid, uuid, uuid, text);
delete from public._functions_before where migration = 4050;
notify pgrst, 'reload schema';
