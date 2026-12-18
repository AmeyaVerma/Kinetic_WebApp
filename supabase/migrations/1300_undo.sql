-- 1300 undo: removes exactly the Kinetic container types 1300 added, then drops its record table.
-- Undo 1302 and 1301 first (1301's rows use these names); this file stops if 1301's record table is still there.
begin;
do $$
begin
  if to_regclass('public._fix_1300') is null then raise exception '_fix_1300 is missing: nothing to undo'; end if;
  if to_regclass('public._fix_1301') is not null then raise exception 'Run 1301_undo.sql first (Kinetic rows still use the ISO names)'; end if;
  perform set_config('app.master_change_apply', '1', true);
  delete from public.container_types t using public._fix_1300 f
   where f.row_id = t.id and t.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
end $$;
drop table public._fix_1300;
commit;
