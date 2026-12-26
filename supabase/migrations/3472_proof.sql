-- After 3472: every line should read ok. Catalog only.
select f || ' has the new rule' k, case when exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = f and prosrc like '%' || t || '%') then 'ok' else 'MISSING' end v
  from (values ('rks_portal_shipments', 'portal_since'), ('rks_portal_shipment', '_portal_hold_line'), ('rks_portal_detention', 'is_rks_tenant'), ('rks_portal_statement', '3472'), ('rks_portal_decide_hbl_draft', '_portal_hbl_issued'),
               ('rks_portal_hbl_drafts', '_portal_hbl_issued'), ('tg_ff_doc_portal_guard', '_rks_do_block_reason'), ('tg_portal_ff_events', 'is_rks_tenant'), ('rks_portal_invoices', '_portal_proforma_kept'), ('portal_new_thread', '3472')) x(f, t)
union all select 'trigger ' || t, case when exists (select 1 from pg_trigger where tgname = t) then 'ok' else 'MISSING' end from (values ('portal_since'), ('zzz_portal_tax_needs_send'), ('zz_portal_doc_sent')) x(t)
union all select s, case when has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'OPEN' else 'ok' end
  from (values ('_portal_hold_line(text)'), ('_portal_hbl_issued(uuid)'), ('_portal_proforma_kept(uuid)')) x(s)
union all select 'kept proformas are closed to everyone', case when has_table_privilege('authenticated', 'public.portal_proforma_kept', 'select') then 'OPEN' else 'ok' end
union all select 'rks_portal_hbl_drafts for signed-in only', case when has_function_privilege('anon', 'public.rks_portal_hbl_drafts()', 'execute') then 'OPEN' when has_function_privilege('authenticated', 'public.rks_portal_hbl_drafts()', 'execute') then 'ok' else 'MISSING' end;
