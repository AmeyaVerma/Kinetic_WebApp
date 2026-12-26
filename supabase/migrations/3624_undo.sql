-- Undo 3624: the functions as they were
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3624 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3624;
drop function if exists public._kl_portal_money(), public._kl_portal_doc_ok(uuid, text);
notify pgrst, 'reload schema';
