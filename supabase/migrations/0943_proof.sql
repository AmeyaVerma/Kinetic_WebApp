-- 0943 proof: read-only checks after applying 0943_mark_booking_test.sql. Ends in ROLLBACK, changes nothing.
BEGIN;
-- 1. the function exists with the expected arguments and is security definer
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'mark_booking_test';
-- 2. anon cannot run it; authenticated can
select has_function_privilege('anon', 'public.mark_booking_test(uuid,boolean,text,boolean)', 'execute') as anon_can_run,
       has_function_privilege('authenticated', 'public.mark_booking_test(uuid,boolean,text,boolean)', 'execute') as authenticated_can_run;
-- 3. the delete guard from 0229 is untouched (bookings are still never deleted)
select tgname from pg_trigger where tgrelid = 'public.ff_shipments'::regclass and tgname = 'aa_guard_no_booking_delete';
-- 4. what the Bin test-data check would count today, per company (TEST-CLAUDE booking RKSF2627000053 shows here once marked)
select t.name, count(*) filter (where f.is_test) as test_bookings, count(*) filter (where not f.is_test and coalesce(f.customer_name, '') ilike '%test%') as named_test_not_flagged
  from public.ff_shipments f join public.tenants t on t.id = f.tenant_id where f.deleted_at is null group by t.name;
-- 5. with no signed-in Admin the call is refused (expect: ERROR Only an Admin ...); kept inside the transaction
-- select public.mark_booking_test((select id from public.ff_shipments limit 1), true, 'proof', false);
ROLLBACK;
