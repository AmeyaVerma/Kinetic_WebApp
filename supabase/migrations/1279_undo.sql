-- 1279 undo: puts add_ff_step_file back exactly as it was (from public._functions_1279_before), then drops the copy.
-- Files already added on Zoho draft or Close shipment steps stay; they are still listed on the step and can be removed there.
do $u$
declare r record;
begin
  if to_regclass('public._functions_1279_before') is null then raise notice '1279 undo: nothing to undo.'; return; end if;
  for r in select * from public._functions_1279_before loop execute r.def; end loop;
  drop table public._functions_1279_before;
end $u$;
