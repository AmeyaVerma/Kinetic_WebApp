-- 1950 proof (read only): every line should say true.
select 'enquiries has source, received_at, lost_to, quote_version' as check,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'enquiries' and column_name in ('source', 'received_at', 'lost_to', 'quote_version')) = 4 as ok
union all select 'enquiry source is a known list', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and conname = 'enquiries_source_known')
union all select 'lost_to cleared off non-Lost', exists (select 1 from pg_trigger where tgrelid = 'public.enquiries'::regclass and tgname = 'a01_enquiries_lost_to_tidy')
union all select 'enquiries still Admin only (one policy)', (select count(*) from pg_policies where tablename = 'enquiries') = 1
union all select 'bookings has the five new columns',
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name in ('business_type', 'nominated_by_agent_id', 'request_sent_at', 'confirmed_at', 'booking_copy_sent_at')) = 5
union all select 'business type is a known list', exists (select 1 from pg_constraint where conrelid = 'public.bookings'::regclass and conname = 'bookings_business_type_known')
union all select 'party_lane_capacity exists with RLS', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.party_lane_capacity')), false)
union all select 'party_lane_capacity Admin only', exists (select 1 from pg_policies where tablename = 'party_lane_capacity' and qual like '%auth_role()%''admin''%')
union all select 'anon cannot read party_lane_capacity', not has_table_privilege('anon', 'public.party_lane_capacity', 'select')
union all select 'Kinetic idle alert setting there', exists (select 1 from public.kl_settings where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and key = 'strategy_idle_alert');
