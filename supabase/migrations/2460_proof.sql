-- Proof for 2460 (read only). Run after 2460 as the service role.
select 'functions' as check,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
         and p.proname in ('kl_bl_release_problem', 'kl_guard_bl_paid', 'bl_sign_problem', 'kl_set_surrender_step', 'kl_surrender_board')) as found,
       5 as expected;
select 'trigger' as check, count(*) as found, 1 as expected from pg_trigger where tgname = 'kl_guard_bl_paid' and not tgisinternal;
select 'table' as check, count(*) as found, 1 as expected from information_schema.tables where table_schema = 'public' and table_name = 'kl_bl_surrenders';
select 'guard uses rule' as check, (pg_get_functiondef('public.kl_guard_bl_release'::regproc) like '%kl_bl_release_problem%')::int as found, 1 as expected;
-- What the rule says today for each Kinetic export booking (needs a session as a Kinetic user; as service role auth_tenant_id is null
-- and the answer is 'Booking not found.'):
-- select b.booking_ref, public.kl_bl_release_problem(b.id) from public.bookings b where b.module = 'nvocc' and b.direction = 'Export' limit 10;
-- RKS / Fedrex untouched: release_blocked_reason and booking_issue_problem are not replaced (kl_do_problem is Kinetic-only).
select 'shared untouched' as check,
       (pg_get_functiondef('public.release_blocked_reason'::regproc) not like '%kl_bl_release_problem%'
        and pg_get_functiondef('public.booking_issue_problem'::regproc) not like '%kl_bl_release_problem%'
        )::int as found, 1 as expected;
select 'DO uses rule' as check, (pg_get_functiondef('public.kl_do_problem'::regproc) like '%kl_bl_release_problem%')::int as found, 1 as expected;
