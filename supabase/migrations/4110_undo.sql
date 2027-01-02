-- Undo of 4110. It puts back every year that is still loaded first, and stops (changing nothing) when people worked on a loaded record since.
set local lock_timeout = '5s';
do $$ declare y text; begin
  if not exists (select 1 from public._functions_before where migration = 4110) then raise exception '4110 is not on this database. Nothing was changed.'; end if;
  for y in select fy from public._old_erp_before group by fy order by max(id) desc loop perform public._old_erp_undo(y); end loop;
end $$;
drop function public._old_erp_undo(text, boolean), public._old_erp_load(jsonb), public._old_erp_boxes(text, uuid, text, jsonb), public._old_erp_sail(text, uuid, text, jsonb, boolean),
  public._old_erp_add(text, text, text, jsonb), public._old_erp_set(text, text, uuid, text, jsonb), public._old_erp_triggers(boolean);
drop table public._old_erp_before;
delete from public._functions_before where migration = 4110;
notify pgrst, 'reload schema';
