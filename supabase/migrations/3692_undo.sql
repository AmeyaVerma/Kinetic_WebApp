-- Undo 3692: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3692 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.hide_record(text, uuid, text), public.put_back_record(uuid), public.removed_records_list(text[], uuid), public._hide_may(text, uuid), public._put_rows(regclass, jsonb, boolean);
delete from public._functions_before where migration = 3692;
notify pgrst, 'reload schema';
