-- Undo 3631: one switch for all companies again, read from the old row, which was never changed
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3631 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3631;
drop function if exists public._kl_push_collect(uuid, uuid, timestamptz, boolean), public._phone_switch(uuid);
drop policy if exists "phone switch of the open company" on public.security_settings; drop policy if exists "signed-in read own phone switch" on public.security_settings;
delete from public.security_settings where key like 'phone\_notifications:%';
notify pgrst, 'reload schema';
