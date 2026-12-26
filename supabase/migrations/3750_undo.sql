-- Undo 3750: the seven functions with their words of before.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3750 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._kl_box_words(text);
drop function if exists public._kl_move_words(text);
delete from public._functions_before where migration = 3750;
notify pgrst, 'reload schema';
