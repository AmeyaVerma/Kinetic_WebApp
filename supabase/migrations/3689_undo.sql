-- Undo 3689: the function bodies as they were.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3689 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
-- the column sailing_date_changes.booking_ids stays (history is never removed); nothing reads it after this undo
delete from public._functions_before where migration = 3689;
notify pgrst, 'reload schema';
