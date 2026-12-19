-- 1740 proof (read only, after applying): every line should say true.
select 'nvocc_booking_id exists' as check, exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'enquiries' and column_name = 'nvocc_booking_id') as ok
union all select 'it points at bookings', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and contype = 'f' and confrelid = 'public.bookings'::regclass)
union all select 'booking_id still points at ff_shipments', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and contype = 'f' and confrelid = 'public.ff_shipments'::regclass)
union all select 'trigger clears the NVOCC link off Won', pg_get_functiondef('public.enquiries_before_write()'::regprocedure) like '%new.nvocc_booking_id := null%'
union all select 'trigger checks the company', pg_get_functiondef('public.enquiries_before_write()'::regprocedure) like '%b.tenant_id = new.tenant_id%'
union all select 'still one Admin-only policy', (select count(*) from pg_policies where tablename = 'enquiries') = 1 and exists (select 1 from pg_policies where tablename = 'enquiries' and policyname = 'enquiries admin only')
union all select 'trigger function not callable by users', not has_function_privilege('authenticated', 'public.enquiries_before_write()', 'execute');
