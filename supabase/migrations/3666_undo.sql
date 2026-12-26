-- Undo 3666: the list goes; the reasons given (paid_line_ok) and the matches stay stored.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3666 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3666;
drop function if exists public.paid_line_match(text, uuid, text), public.paid_line_candidates(text, uuid), public.paid_line_right(text, uuid, text, boolean), public.paid_no_bank_state(), public.paid_no_bank_line(), public._paid_line_gate(), public._paid_no_bank_line(uuid), public._paid_bank_connected(uuid);
notify pgrst, 'reload schema';
