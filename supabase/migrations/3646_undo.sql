-- Undo 3646: the Company report has no NVOCC funds.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3646 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._kl_nv_funds(uuid);
delete from public._functions_before where migration = 3646;
notify pgrst, 'reload schema';
