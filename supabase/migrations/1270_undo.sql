-- 1270 undo: puts zoho_begin_bill back exactly as it was, then drops the copy.
do $u$
declare r record;
begin
  for r in select def from public._functions_1270_before loop execute r.def; end loop;
end $u$;
drop table public._functions_1270_before;
