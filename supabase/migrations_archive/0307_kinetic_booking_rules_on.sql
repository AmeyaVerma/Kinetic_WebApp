-- 0307  KP3a (K5c): Kinetic Freight bookings run on the RKS booking rules and screens. Apply only after 0306.
-- Undo: update public.tenants set ff_rks_rules = false where name ilike 'kinetic%';
update public.tenants set ff_rks_rules = true where id = '346b813c-572d-487a-ba55-e800f04753fd';
