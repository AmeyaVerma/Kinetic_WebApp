-- Renumbered 1269 on 17 Dec: 1268 was also used by the parties ledger (cd049d4). This file was APPLIED LIVE on 17 Dec as "1268";
-- its saved copy in the database is still named public._functions_1268_before (the undo uses that name).
-- 1268 undo: puts the 9 functions back exactly as they were, then drops the copy.
do $u$
declare r record;
begin
  if to_regclass('public._functions_1268_before') is null then raise notice '1268 undo: nothing to undo.'; return; end if;
  for r in select * from public._functions_1268_before loop execute r.def; end loop;
  drop table public._functions_1268_before;
end $u$;
