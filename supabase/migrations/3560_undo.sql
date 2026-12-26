-- Undo 3560: the function bodies as they were, the ticks, the notice people and the settings it added.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3560 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3560;
delete from public.access_grants where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and granted_by = '3560: Siddharth, same people as RKS';
delete from public.container_notice_people where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
delete from public.kl_settings where updated_by = 'migration 3560';
drop function if exists public.box_days_rule(uuid), public.box_rights_rule(uuid), public.box_notice_rule(uuid), public.date_order_rule(uuid), public.weight_rule(uuid), public.invoice_warning_rule(uuid), public.sail_by_date_rule(uuid), public.auto_close_rule(uuid), public._kl_feature(uuid, text);
