-- 1302 undo: sets the 16 old Kinetic container type names active again (exactly the rows in _fix_1302), then drops the record table.
begin;
do $$
begin
  if to_regclass('public._fix_1302') is null then raise exception '_fix_1302 is missing: nothing to undo'; end if;
  perform set_config('app.master_change_apply', '1', true);
  update public.container_types t set active = f.old_active from public._fix_1302 f
   where f.row_id = t.id and t.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
end $$;
drop table public._fix_1302;
commit;
