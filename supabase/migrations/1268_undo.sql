-- 1268 undo: puts the 9 functions back exactly as they were, then drops the copy.
do $u$
declare r record;
begin
  if to_regclass('public._functions_1268_before') is null then raise notice '1268 undo: nothing to undo.'; return; end if;
  for r in select * from public._functions_1268_before loop execute r.def; end loop;
  drop table public._functions_1268_before;
end $u$;
