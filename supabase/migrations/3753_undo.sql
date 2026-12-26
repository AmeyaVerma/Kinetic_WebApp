-- Undo 3753: the three functions as they were.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3753 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._kl_soa_owes(uuid, uuid);
drop function if exists public._kl_soa_bls(uuid);
delete from public._functions_before where migration = 3753;
notify pgrst, 'reload schema';
