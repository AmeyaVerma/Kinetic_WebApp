-- 1265 undo: puts the 4 invoicing functions back exactly as they were, drops the copy and the _co_short helper.
do $u$
declare r record;
begin
  if to_regclass('public._functions_1265_before') is null then raise notice '1265 undo: nothing to undo.'; return; end if;
  for r in select * from public._functions_1265_before loop execute r.def; end loop;
  drop table public._functions_1265_before;
  drop function if exists public._co_short(uuid);
end $u$;
