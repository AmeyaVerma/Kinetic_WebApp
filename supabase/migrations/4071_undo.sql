-- Undo of 4071: a change of dates on a booking that is on no voyage of the vessel list moves that booking only, as before. Dates already changed stay. Put the website back first.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4071) then raise exception '4071 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4071 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.sailing_moves(uuid);
drop function public._same_sailing_move(uuid, uuid[], jsonb, jsonb);
drop function public._same_sailing(uuid, uuid, uuid);
drop function public._sail_port(text);
drop function public._sail_key(text);
delete from public._functions_before where migration = 4071;
notify pgrst, 'reload schema';
