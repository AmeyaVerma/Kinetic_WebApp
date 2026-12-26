-- Undo 3811 (after undoing 3830, 3824 to 3820 and 3812): every function as it was. The list loses its two new columns, so it is made again, first: others are checked against it.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.rks_portal_shipments();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3811 and signature <> '(done)' order by signature <> 'public.rks_portal_shipments()' loop execute r.body; end loop;
end $u$;
revoke all on function public.rks_portal_shipments() from public, anon;
grant execute on function public.rks_portal_shipments() to authenticated, service_role;
drop policy if exists "portal invoice pdf read" on storage.objects;
drop function if exists public._portal_bl_word(uuid);
delete from public._functions_before where migration = 3811;
notify pgrst, 'reload schema';
