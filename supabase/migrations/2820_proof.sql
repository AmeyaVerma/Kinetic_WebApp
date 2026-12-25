-- After 2820: every line should read ok. Catalog only, reads no row data. The full behaviour proof (TEST portal logins, staff before/after)
-- is 2820_dryrun_test_only.sql.
with fenced(t) as (values ('bookings'), ('bl_state'), ('bls'), ('invoices'), ('invoice_lines'), ('booking_containers'), ('kl_delivery_orders'),
                          ('parties'), ('booking_documents'), ('booking_milestones'))
select 'fence on all 10 tables (restrictive, select, authenticated)' k,
       case when (select count(*) from fenced f join pg_policies p on p.schemaname = 'public' and p.tablename = f.t
                   and p.policyname = 'portal fence: no direct reads' and p.permissive = 'RESTRICTIVE' and p.cmd = 'SELECT'
                   and p.roles = '{authenticated}') = 10 then 'ok' else 'MISSING' end v
union all select 'no table here forces RLS on its owner (portal functions keep working)',
       case when not exists (select 1 from fenced f join pg_class c on c.oid = ('public.' || f.t)::regclass where c.relforcerowsecurity) then 'ok' else 'CHECK' end
union all select 'portal functions are security definer',
       case when (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prosecdef
                   and proname in ('_portal_fenced', 'portal_my_bookings', 'portal_my_milestones', 'portal_my_documents', 'portal_my_invoices',
                                   '_portal_invoice_ids', 'portal_booking_document_file', 'portal_invoice_file')) = 8 then 'ok' else 'MISSING' end
union all select 'signed-in can call the portal functions',
       case when has_function_privilege('authenticated', 'public.portal_my_bookings()', 'execute')
             and has_function_privilege('authenticated', 'public.portal_my_documents()', 'execute')
             and has_function_privilege('authenticated', 'public.portal_my_invoices()', 'execute')
             and has_function_privilege('authenticated', 'public.portal_invoice_file(uuid)', 'execute')
             and has_function_privilege('authenticated', 'public.portal_booking_document_file(uuid)', 'execute') then 'ok' else 'MISSING' end
union all select 'logged-out visitors cannot call them',
       case when not has_function_privilege('anon', 'public.portal_my_bookings()', 'execute')
             and not has_function_privilege('anon', 'public.portal_my_invoices()', 'execute')
             and not has_function_privilege('anon', 'public.portal_invoice_file(uuid)', 'execute')
             and not has_function_privilege('authenticated', 'public._portal_invoice_ids()', 'execute') then 'ok' else 'OPEN' end
union all select 'customer upload rule no longer reads bookings inline',
       case when exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'portal adds customer files'
                          and with_check like '%portal_can_see_booking(try_uuid(%' and with_check not like '%FROM bookings%') then 'ok' else 'CHECK' end
union all select 'document rule hides MBL copy and TDS letter, shows CRO',
       case when public._portal_doc_hidden('Line MBL release copy') and public._portal_doc_hidden('TDS_LETTER') and not public._portal_doc_hidden('CRO')
             and not public._portal_doc_hidden('Arrival notice') then 'ok' else 'CHECK' end
union all select 'no portal function returns a section-3 column',
       case when not exists (
         select 1 from pg_proc p
          where p.pronamespace = 'public'::regnamespace
            and (p.proname like 'portal\_%' or p.proname like 'rks\_portal\_%' or p.proname like 'kl\_customer\_%' or p.proname like 'kl\_agent\_%' or p.proname like 'kl\_portal\_%')
            and p.proname not like 'portal\_staff\_%'
            and pg_get_function_result(p.oid) ~* '\m(mbl[a-z_]*|shipping_line|carrier_name|hold_reason|cancel_reason|void_reason|delete_reason|notes|remarks|rate_source[a-z_]*|buy[a-z_]*|cost[a-z_]*|margin|profit|rebate|sanctions_note|tax_override_reason|zoho_exception_reason|note_reason[a-z_]*)\M')
       then 'ok' else 'CHECK' end;
