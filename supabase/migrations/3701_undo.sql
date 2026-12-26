-- Undo 3701 (after undoing 3720, 3714 to 3710 and 3702): every function as it was. The list loses its two new columns, so it is made again, first: others are checked against it.
drop function if exists public.rks_portal_shipments();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3701 and signature <> '(done)' order by signature <> 'public.rks_portal_shipments()' loop execute r.body; end loop;
end $u$;
revoke all on function public.rks_portal_shipments() from public, anon;
grant execute on function public.rks_portal_shipments() to authenticated, service_role;
delete from public._functions_before where migration = 3701;
notify pgrst, 'reload schema';
