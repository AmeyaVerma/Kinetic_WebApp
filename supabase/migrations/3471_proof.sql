-- After 3471: every line should read ok. Catalog only.
select s k, case when to_regprocedure('public.' || s) is null then 'MISSING' when not has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'NOT GRANTED'
                 when has_function_privilege('anon', to_regprocedure('public.' || s), 'execute') then 'OPEN TO VISITORS' else 'ok' end v
  from (values ('rks_portal_pdf_wanted(uuid[])'), ('rks_portal_pdf_keep(uuid,text)'), ('_portal_pdf_may_save(text)')) f(s)
union all select s, case when has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'OPEN' else 'ok' end
  from (values ('_portal_invoice_unapproved(uuid)'), ('_portal_pdf_path(uuid)'), ('_portal_pdf_current(uuid,text)'), ('_portal_pdf_may(uuid)')) f(s)
union all select proname || ' checks the copy', case when prosrc like '%_portal_pdf_current%' then 'ok' else 'MISSING' end from pg_proc where pronamespace = 'public'::regnamespace and proname in ('rks_portal_invoices', 'portal_invoice_file')
union all select 'staff can save the file', case when exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'portal invoice pdf save') then 'ok' else 'MISSING' end;
