-- Proof for 2510 (read-only). Expect every check = true.
select 'tables' as chk, (to_regclass('public.kl_slot_rates') is not null and to_regclass('public.kl_booking_slot_costs') is not null) as ok
union all select 'rls on', (select bool_and(relrowsecurity) from pg_class where oid in ('public.kl_slot_rates'::regclass, 'public.kl_booking_slot_costs'::regclass))
union all select 'functions', (to_regprocedure('public.kl_slot_rate_match(uuid,text)') is not null and to_regprocedure('public.kl_set_booking_slot_costs(uuid,jsonb)') is not null)
union all select 'anon cannot run', not has_function_privilege('anon', 'public.kl_set_booking_slot_costs(uuid,jsonb)', 'EXECUTE')
union all select 'no orphan slot lines', not exists (select 1 from public.kl_booking_slot_costs s where s.charge_id is null);
