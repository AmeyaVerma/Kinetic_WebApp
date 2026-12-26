-- Undo 3752: the approvals as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists a0_approval_not_forged on public.approvals;
drop function if exists public.tg_approval_not_forged();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3752 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3752;
notify pgrst, 'reload schema';
