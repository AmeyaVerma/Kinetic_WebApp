-- Undo of 4047: the long shipment details come back on the SOA line. Notes already made keep what they say.
set local lock_timeout = '5s';
do $u$ declare b text; begin
  select body into b from public._functions_before where migration = 4047 and signature = 'public.agent_debit_note_make(jsonb)';
  if b is null then raise exception '4047 has not been run. Nothing was changed.'; end if;
  execute b;
end $u$;
drop function public._agent_note_label(text, text, text, text);
delete from public._functions_before where migration = 4047;
notify pgrst, 'reload schema';
