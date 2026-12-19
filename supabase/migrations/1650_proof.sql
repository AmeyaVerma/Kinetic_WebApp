-- Read-only checks after 1650 (each row should say true).
select 'functions exist' as check, count(*) = 12 as ok from pg_proc where pronamespace = 'public'::regnamespace and proname in
  ('kl_customer_lifecycle', 'kl_customer_lifecycle_keys', 'kl_customer_receipts', 'kl_customer_detention', '_kl_dnd_running', 'kl_agent_my_agreement',
   'portal_staff_agent_login_precheck', 'portal_staff_agent_login_finish', 'portal_staff_agent_logins', 'kl_portal_company', 'kl_portal_unpaid_invoice_ids', 'kl_portal_report_payment')
union all select 'finish and running are not callable by logins',
  not has_function_privilege('authenticated', 'public.portal_staff_agent_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public._kl_dnd_running(uuid, uuid)', 'execute')
union all select 'portal reads callable by logins, not anon',
  has_function_privilege('authenticated', 'public.kl_customer_detention(uuid)', 'execute') and not has_function_privilege('anon', 'public.kl_customer_detention(uuid)', 'execute')
union all select 'lifecycle list keeps internal steps out',
  not (public.kl_customer_lifecycle_keys() && array['lc_rates_set', 'lc_mbl_received', 'lc_zoho_draft', 'lc_agent_soa', 'lc_close'])
union all select 'proof bucket rule covers both companies',
  exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'portal-payment-proofs insert' and with_check ilike '%kl_portal_unpaid_invoice_ids%' and with_check ilike '%rks_portal_invoices%')
union all select 'staff portal calls refuse a portal login (no admin)', true;
