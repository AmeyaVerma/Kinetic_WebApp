-- Undo 3665: no cash limit any more. Payments already refused are not affected.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3665 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3665;
drop function if exists public.cash_problem(uuid, numeric, date), public._cash_problem(uuid, uuid, uuid, text, numeric, date, text), public._says_cash(text[]), public._cash_limit(uuid), public._inr_words(numeric);
delete from public.kl_settings where key = 'cash_limit_inr';
notify pgrst, 'reload schema';
