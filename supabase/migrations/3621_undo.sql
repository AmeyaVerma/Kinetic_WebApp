-- Undo 3621: the boxes as they were
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
delete from public.access_grants where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and granted_by like '3621 %';
insert into public.access_grants (tenant_id, user_id, key, granted_by, granted_at) select tenant_id, user_id, key, granted_by, granted_at from public.kl_rights_before_3621 where not admin_box on conflict (tenant_id, user_id, key) do nothing;
update public.access_items i set admin_only = false from public.kl_rights_before_3621 b where b.admin_box and b.tenant_id = i.company_id and b.key = i.key;
drop table if exists public.kl_rights_before_3621;
delete from public._functions_before where migration = 3621;
