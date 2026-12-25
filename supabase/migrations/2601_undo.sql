-- Undo 2601: the five Finance functions back as they were (from _kl_2601_backup). Run this before 2600_undo.
begin;
do $$
declare r record; n int := 0;
begin
  if to_regclass('public._kl_2601_backup') is null then raise exception '2601 undo: no backup table, so 2601 never ran'; end if;
  for r in select fn, def from public._kl_2601_backup loop execute r.def; n := n + 1; end loop;
  if n <> 5 then raise exception '2601 undo: expected 5 saved functions, found %', n; end if;
end $$;
drop table public._kl_2601_backup;
commit;
