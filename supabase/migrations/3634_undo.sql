-- Undo 3634: the plain freight right opens the two tables again
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3634 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3634;
drop policy if exists rks_money_admin_only on public.quotation_lines; drop policy if exists rks_money_admin_only on public.quotation_vendor_quotes;
notify pgrst, 'reload schema';
