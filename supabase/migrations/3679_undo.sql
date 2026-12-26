-- Undo 3679: the functions as they were. The switches of this package go off with the undo of 3758.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3679 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3679;
drop function if exists public._zoho_item_no(uuid, text, text);
notify pgrst, 'reload schema';
