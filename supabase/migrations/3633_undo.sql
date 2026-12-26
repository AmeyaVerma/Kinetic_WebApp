-- Undo 3633: one person in the code, one margin for all, mail queued and credit limits read at Kinetic as before
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3633 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3633;
drop policy if exists "small switches of the open company" on public.security_settings; drop function if exists public.min_margin_pct();
delete from public.security_settings where key = 'problem_report_to' or key like 'min\_margin\_pct:%';
delete from public.kl_settings where key = 'mailbox_connected';
notify pgrst, 'reload schema';
