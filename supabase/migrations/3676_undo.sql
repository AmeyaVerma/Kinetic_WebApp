-- Undo 3676. Files moved or removed meanwhile keep their place, their name and their reason.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3676 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3676;
drop function if exists public.ff_docs_never(uuid), public._ff_doc_never(uuid);
notify pgrst, 'reload schema';
