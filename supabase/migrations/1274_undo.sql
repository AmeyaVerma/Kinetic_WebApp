-- Renumbered 1274 on 17 Dec: 1273 is also RKS tax invoice numbers (another session). This file was APPLIED LIVE on 17 Dec as "1273";
-- its saved copy in the database is still named public._functions_1273_before (the undo uses that name).
-- 1273 undo: puts the 3 functions back exactly as they were, drops the copy and the prefix helper.
do $u$
declare r record;
begin
  for r in select def from public._functions_1273_before loop execute r.def; end loop;
end $u$;
drop table public._functions_1273_before;
drop function if exists public._doc_prefix(uuid);
