-- Proof of 3928: every row must be true. Reads only.
select 'the list holds only Admins' what, not exists (select 1 from public.cfs_profit_viewers v join public.profiles p on p.id = v.user_id where p.role::text <> 'admin') ok
union all select 'nobody reads or changes the list from the app', not (has_table_privilege('authenticated', 'public.cfs_profit_viewers', 'select, insert, update, delete') or has_table_privilege('anon', 'public.cfs_profit_viewers', 'select, insert, update, delete'))
union all select 'the profit figures, other billing and the tax rate ask the list', (select count(*) = 4 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('cfs_profit_cards', 'cfs_other_billing_save', 'cfs_other_billing_remove', 'profit_tax_rate_set') and prosrc like '%cfs_sees_profit()%')
union all select 'other billing is read by the list only', (select count(*) = 1 and bool_and(qual like '%cfs_sees_profit%') from pg_policies where schemaname = 'public' and tablename = 'cfs_other_billing')
union all select 'signed out nobody asks', not has_function_privilege('anon', 'public.cfs_sees_profit()', 'execute')
union all select 'it is marked as run', exists (select 1 from public._functions_before where migration = 3928 and signature = '(done)');
