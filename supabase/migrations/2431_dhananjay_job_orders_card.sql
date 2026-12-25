-- 2431 (Ameya, 21 Dec, 1:02 PM: "dhananjay sir sees the 3rd card only" on the row Freight invoices not raised / Odex / Job orders):
-- Dhananjay gets the "Job orders to be sent" Home card. Sudarshan keeps only Freight from that row (no change), Chitra keeps Odex and
-- Job orders (and Freight, which he asked for earlier). Idempotent. Undo: 2431_undo.sql.
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select t.id, '8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'home.card.joborders.view', '2431: Ameya, Home cards'
  from public.tenants t
 where public.is_rks_tenant(t.id)
   and exists (select 1 from public.memberships m where m.tenant_id = t.id and m.user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd')
   and not exists (select 1 from public.access_grants x where x.tenant_id = t.id and x.user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd' and x.key = 'home.card.joborders.view');
