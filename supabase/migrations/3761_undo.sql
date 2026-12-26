-- Undo 3761: the functions as they were. Word files and files over 10 MB that were uploaded stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3761 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger if exists zz_kl_soa_asks_close on public.kl_settlements;
drop function if exists public.tg_kl_soa_asks_close();
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array_remove(allowed_mime_types, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') where id = 'booking-documents';
delete from public._functions_before where migration = 3761;
notify pgrst, 'reload schema';
