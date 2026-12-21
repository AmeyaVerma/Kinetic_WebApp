-- 2430 (Ameya, 21 Dec): who sees which RKS Home card.
--   "Chitra ma'am ... make sure she sees exactly what i see on the homepage except the attached card" (the Money card),
--   "for sudarshan sir, only the money party and the invoices and the attached part should be shown",
--   "for dhananjay sir only show the attached cards" (Containers at destination, Arriving and sailing this week) "along with the icd
--   pendency report which is to be shown to admins and chitra ma'am and dhannajay sir",
--   "make sure chitra ma'am has these too and the job orders to be sent card".
-- One tick per Home card, at RKS only. An Admin holds every tick. A staff login holding any of these ticks gets the Admin Home with only
-- its ticked cards; every other staff login keeps the staff Home. The ticks show in the usual access screen, so later changes need no SQL.
-- Idempotent. Undo: 2430_undo.sql.

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('home.card.todo.view',       'rks', 'Home', 'Home card "Needs you today": see', 'view', null, 4301),
  ('home.card.week.view',       'rks', 'Home', 'Home card "Arriving and sailing this week": see', 'view', null, 4302),
  ('home.card.freight.view',    'rks', 'Home', 'Home card "Freight invoices not raised": see', 'view', null, 4303),
  ('home.card.odex.view',       'rks', 'Home', 'Home card "Shipments to be filed on Odex": see', 'view', null, 4304),
  ('home.card.joborders.view',  'rks', 'Home', 'Home card "Job orders to be sent": see', 'view', null, 4305),
  ('home.card.containers.view', 'rks', 'Home', 'Home card "Containers at destination": see', 'view', null, 4306),
  ('home.card.pendency.view',   'rks', 'Home', 'Home card "ICD pendency": see', 'view', null, 4307),
  ('home.card.money.view',      'rks', 'Home', 'Home card "Money" (customers owe us, proformas, unbilled, collected): see', 'view', null, 4308),
  ('home.card.zoho.view',       'rks', 'Home', 'Home card "Not booked in Zoho yet": see', 'view', null, 4309),
  ('home.card.fx.view',         'rks', 'Home', 'Home card "Exchange rate": see', 'view', null, 4310),
  ('home.card.missing.view',    'rks', 'Home', 'Home card "Missing on open bookings": see', 'view', null, 4311)
on conflict (key) do nothing;

insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, 'page', false, c.key = 'home.card.money.view', null, c.sort
  from public.access_catalogue c cross join public.tenants t
 where c.key like 'home.card.%' and public.is_rks_tenant(t.id)
on conflict (company_id, key) do nothing;

-- The three people, at RKS only, where they are members.
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select t.id, g.uid, g.key, '2430: Ameya, Home cards'
  from public.tenants t
  cross join (values
    -- Chitra Lad: every card but Money
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.todo.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.week.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.freight.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.odex.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.joborders.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.containers.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.pendency.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.zoho.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.fx.view'),
    ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'home.card.missing.view'),
    -- Sudarshan Birwedkar: Money and the invoice cards
    ('be7d3715-3883-4584-82d2-323e96d64cc8'::uuid, 'home.card.money.view'),
    ('be7d3715-3883-4584-82d2-323e96d64cc8'::uuid, 'home.card.freight.view'),
    ('be7d3715-3883-4584-82d2-323e96d64cc8'::uuid, 'home.card.zoho.view'),
    -- Dhananjay: Containers at destination, Arriving and sailing this week, ICD pendency
    ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'home.card.containers.view'),
    ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'home.card.week.view'),
    ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'home.card.pendency.view')
  ) g(uid, key)
 where public.is_rks_tenant(t.id)
   and exists (select 1 from public.memberships m where m.tenant_id = t.id and m.user_id = g.uid)
   and not exists (select 1 from public.access_grants x where x.tenant_id = t.id and x.user_id = g.uid and x.key = g.key);
