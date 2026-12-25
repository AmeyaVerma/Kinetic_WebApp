-- Undo 3410. History lines written meanwhile stay.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3410 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3410;
drop function if exists public._num_or_null(text);
drop function if exists public._audit_core(text, jsonb);
