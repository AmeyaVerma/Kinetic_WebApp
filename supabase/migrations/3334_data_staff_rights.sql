-- 3334 DATA (RKS audit, 25 Dec 2026): the rights of three people at RKS, exact list. Items F18, F40, F80, F81, F141. Kinetic rights are not touched.
-- Every row is one box on the Permissions page. The change history keeps who had what; 3334_undo.sql puts all of it back.

-- F40 Dhananjay (containers, and documents when Chitra is away). Taken away, 13: rights he never used or that do nothing. He keeps every document right except
-- "Share with the customer portal", the job orders, the status report, the container and Lifecycle boxes, and rb.shipment.use, which saves what is read from an
-- uploaded DO.
delete from public.access_grants where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd' and key in (
  'rb.history.view', 'rb.comments.view', 'rb.comments.use', 'rb.lifecycle.skip.use', 'rb.documents.share_portal.use', 'rb.reuse.use',
  'home.card.fx.view', 'home.fx_rate.view', 'tracker.export.use', 'tracker.mark_milestone.use', 'detention.export.use', 'rb.shipment.cha.use',
  'rb.shipment.key_change_request.use');
-- F80, F81 Dhananjay: the Bookings list (the status report opens from it), and changing container details
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430', '8b16fab2-7df4-442e-adf7-4275c75bc2cd', k, '3334 (owner''s decision, 25 Dec 2026)' from (values ('bookings.list.view'), ('rb.container.use')) v(k)
on conflict (tenant_id, user_id, key) do nothing;

-- F81 Chitra: the two container cards on Home
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430', '0137b53c-1264-43df-82ca-938a564fc977', k, '3334 (owner''s decision, 25 Dec 2026)' from (values ('home.card.containers.view'), ('home.card.pendency.view')) v(k)
on conflict (tenant_id, user_id, key) do nothing;

-- F18, F141 Chitra and Sudarshan: the five "remove" rights, and changing shipping lines and lifecycle steps (Admin only from 3331)
delete from public.access_grants where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
   and user_id in ('0137b53c-1264-43df-82ca-938a564fc977', 'be7d3715-3883-4584-82d2-323e96d64cc8')
   and key in ('master.agents.remove.use', 'master.cfs.remove.use', 'master.empty_yards.remove.use', 'master.parties.remove.use', 'master.vendors.remove.use',
               'master.lines.use', 'master.lifecycle_steps.use');
