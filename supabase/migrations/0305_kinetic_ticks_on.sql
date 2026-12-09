-- 0305  KP1: turn the ticks switch on for Kinetic (tenants.ticks_on). Apply only after 0304 and its proof.
-- Undo: update public.tenants set ticks_on = false where name ilike 'kinetic%';
update public.tenants set ticks_on = true where id = '346b813c-572d-487a-ba55-e800f04753fd';
