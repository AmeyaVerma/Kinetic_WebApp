-- 1264 undo: puts the 7 booking functions back exactly as they were (from public._functions_1264_before), then drops the copy.
do $u$
declare r record;
begin
  if to_regclass('public._functions_1264_before') is null then raise notice '1264 undo: nothing to undo.'; return; end if;
  for r in select * from public._functions_1264_before loop execute r.def; end loop;
  drop table public._functions_1264_before;
end $u$;
