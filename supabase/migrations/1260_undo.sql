-- 1260 undo: put every policy back exactly as it was before 1260 (from the copy 1260 kept), then drop the copy.
do $$
declare r record; v_sql text;
begin
  if to_regclass('public._policies_1260_before') is null then raise exception '1260 undo: the copy public._policies_1260_before is missing'; end if;
  for r in select * from public._policies_1260_before loop
    v_sql := format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    if r.qual is not null then v_sql := v_sql || ' using (' || r.qual || ')'; end if;
    if r.with_check is not null then v_sql := v_sql || ' with check (' || r.with_check || ')'; end if;
    execute v_sql;
  end loop;
end $$;
drop table public._policies_1260_before;
