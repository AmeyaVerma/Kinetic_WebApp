-- Renumbered 1272 on 17 Dec: 1270 and 1271 were also used by other sessions (TDS slabs, invoice line edits). This file was APPLIED LIVE on 17 Dec as "1270";
-- its saved copy in the database is still named public._functions_1270_before (the undo uses that name).
-- 1270 undo: puts zoho_begin_bill back exactly as it was, then drops the copy.
do $u$
declare r record;
begin
  for r in select def from public._functions_1270_before loop execute r.def; end loop;
end $u$;
drop table public._functions_1270_before;
