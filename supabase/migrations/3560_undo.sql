-- Undo 3560: the function bodies as they were, the ticks, the notice people and the settings it added.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3560 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3560;
delete from public.access_grants where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and granted_by = '3560: Siddharth, same people as RKS';
-- only the four people 3560 put on the list; anybody added since stays
delete from public.container_notice_people p using (values ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, false), ('0137b53c-1264-43df-82ca-938a564fc977', false), ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', false), ('2aee237f-6dc4-4a4a-8fc6-4d77839cd579', true)) x(u, l)
 where p.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and p.user_id = x.u and p.only_late = x.l;
-- closing by itself goes off also when an Admin had said yes: that yes was given to this list, and a new run starts with no again
delete from public.kl_settings where updated_by = 'migration 3560' or key = 'auto_close_on';
drop function if exists public.box_days_rule(uuid), public.box_rights_rule(uuid), public.box_notice_rule(uuid), public.date_order_rule(uuid), public.weight_rule(uuid), public.invoice_warning_rule(uuid), public.sail_by_date_rule(uuid), public.auto_close_rule(uuid), public._kl_feature(uuid, text);
