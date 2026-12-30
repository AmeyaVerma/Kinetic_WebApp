-- Undo 4030: "Start from approved rates" reads the older rate list only, as before. Nothing is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare v text; begin
  select body into v from public._functions_before where migration = 4030 and signature = 'public.rks_approved_sell_lines(uuid)';
  if v is null then raise exception '4030 is not there. Nothing was changed.'; end if;
  execute v;
end $u$;
delete from public._functions_before where migration = 4030;
notify pgrst, 'reload schema';
