-- Undo 3647: rks_unbilled for RKS only, without kind and missing_part.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3647 and signature not in ('(done)', 'unbilled') loop execute r.body; end loop;
  drop function if exists public.rks_unbilled();
  for r in select body from public._functions_before where migration = 3647 and signature = 'unbilled' loop execute r.body; end loop;
end $u$;
revoke all on function public.rks_unbilled() from public, anon;
grant execute on function public.rks_unbilled() to authenticated, service_role;
drop function if exists public._kl_unbilled(uuid);
delete from public._functions_before where migration = 3647;
notify pgrst, 'reload schema';
