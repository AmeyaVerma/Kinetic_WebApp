-- A second run stops here and changes nothing; 3621_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3621 and signature = '(done)') then raise exception '3621 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3621 DATA (A2: Y1, S2): the rights of three people at KINETIC, the same as at RKS (owner's decision; model 3334). RKS and Fedrex rights are not touched.
-- Every row is one box on the Permissions page. The rows taken away are kept in kl_rights_before_3621, so 3621_undo.sql puts exactly them back.
create table if not exists public.kl_rights_before_3621 as select g.*, false as admin_box from public.access_grants g where false;
alter table public.kl_rights_before_3621 enable row level security;
revoke all on public.kl_rights_before_3621 from public, anon, authenticated;

-- Dhananjay: the 13 rights he no longer has at RKS. His DO desk, equipment, fleet, repair, document and container rights stay.
with gone as (delete from public.access_grants where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd' and key in (
  'rb.history.view', 'rb.comments.view', 'rb.comments.use', 'rb.lifecycle.skip.use', 'rb.documents.share_portal.use', 'rb.reuse.use', 'home.card.fx.view',
  'home.fx_rate.view', 'tracker.export.use', 'tracker.mark_milestone.use', 'detention.export.use', 'rb.shipment.cha.use', 'rb.shipment.key_change_request.use') returning *)
insert into public.kl_rights_before_3621 select g.*, false from gone g;
-- Dhananjay: both Bookings lists. Neither carries a sell, a buy or a slot cost.
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '8b16fab2-7df4-442e-adf7-4275c75bc2cd', k, '3621 (owner''s decision, 26 Dec 2026)' from (values ('kbookings.nvocc_list.view'), ('kbookings.ff_list.view')) v(k)
on conflict (tenant_id, user_id, key) do nothing;
-- Chitra: the two container cards on Home
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '0137b53c-1264-43df-82ca-938a564fc977', k, '3621 (owner''s decision, 26 Dec 2026)' from (values ('home.card.containers.view'), ('home.card.pendency.view')) v(k)
on conflict (tenant_id, user_id, key) do nothing;
-- Chitra and Sudarshan: changing shipping lines and lifecycle steps is for Admins, as at RKS (3331, 3334)
with gone as (delete from public.access_grants where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
   and user_id in ('0137b53c-1264-43df-82ca-938a564fc977', 'be7d3715-3883-4584-82d2-323e96d64cc8') and key in ('master.lines.use', 'master.lifecycle_steps.use') returning *)
insert into public.kl_rights_before_3621 select g.*, false from gone g;
insert into public.kl_rights_before_3621 (tenant_id, user_id, key, admin_box)
select company_id, null, key, true from public.access_items where company_id = '346b813c-572d-487a-ba55-e800f04753fd' and key in ('master.lines.use', 'master.lifecycle_steps.use') and not admin_only;
update public.access_items set admin_only = true where company_id = '346b813c-572d-487a-ba55-e800f04753fd' and key in ('master.lines.use', 'master.lifecycle_steps.use') and not admin_only;

insert into public._functions_before (migration, signature, body) values (3621, '(done)', 'select 1');
