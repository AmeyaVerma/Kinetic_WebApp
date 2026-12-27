-- Undo 4005: the three functions as they were. The three new columns stay on party_advances, so no uploaded advice is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $do$
declare r record;
begin
  if not exists (select 1 from public._functions_before where migration = 4005 and signature = '(done)') then raise exception '4005 is not there. Nothing was changed.'; end if;
  drop function if exists public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text, text, text);
  for r in select body from public._functions_before where migration = 4005 and signature <> '(done)' loop execute r.body; end loop;
end $do$;
revoke all on function public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text) from public, anon;
grant execute on function public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text) to authenticated, service_role;
delete from public._functions_before where migration = 4005;
notify pgrst, 'reload schema';
