-- Undo 3648: the reminder is for RKS only, without kind.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3648 and signature not in ('(done)', 'rates') loop execute r.body; end loop;
  drop function if exists public.rks_rates_missing();
  for r in select body from public._functions_before where migration = 3648 and signature = 'rates' loop execute r.body; end loop;
end $u$;
revoke all on function public.rks_rates_missing() from public, anon;
grant execute on function public.rks_rates_missing() to authenticated, service_role;
delete from public._functions_before where migration = 3648;
notify pgrst, 'reload schema';
