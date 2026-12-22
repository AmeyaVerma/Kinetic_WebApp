-- 2805 (Siddharth, 22 Dec, access plan): Kinetic Home follows the same per-card ticks as RKS ("same split as RKS").
-- The home.card.<id>.view items exist only for RKS; this adds them for Kinetic and gives Chitra, Dhananjay and Sudarshan
-- the same Home cards at Kinetic as they hold at RKS. Undo: 2805_undo.sql.
insert into public.access_items (key, company_id, parent_key, label, page, kind, admin_only, money, needs, sort)
select i.key, '346b813c-572d-487a-ba55-e800f04753fd'::uuid, i.parent_key, i.label, i.page, i.kind, i.admin_only, i.money, i.needs, i.sort
  from public.access_items i
 where i.company_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and i.key like 'home.card.%'
on conflict do nothing;
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd'::uuid, g.user_id, g.key, '594349ec-eea9-40e1-82c9-3cf75ec36ac2'::uuid
  from public.access_grants g
 where g.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and g.key like 'home.card.%'
   and g.user_id in ('0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd', 'be7d3715-3883-4584-82d2-323e96d64cc8')
on conflict do nothing;
