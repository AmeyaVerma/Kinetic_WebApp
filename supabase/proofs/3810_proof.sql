-- After 3810: every line should read ok. Catalog and switches only. Note: 3810_undo.sql drops kl_portal_docs, so the record of what was sent to customers is lost with it.
select s k, case when to_regprocedure('public.' || s) is null then 'MISSING' when has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'OPEN' else 'ok' end v
  from (values ('_portal_rules_on(uuid)'), ('_kl_portal_rows()'), ('_kl_portal_booking(text)'), ('_kl_portal_docs()'), ('_kl_portal_doc_file(uuid)'), ('_kl_portal_drafts()'), ('_kl_portal_decide_draft(uuid,boolean,text)'),
               ('_kl_portal_boxes()'), ('_kl_portal_sheet()'), ('_kl_do_ask_state(uuid,uuid)')) x(s)
union all select 'kl_portal_docs is closed', case when to_regclass('public.kl_portal_docs') is null then 'MISSING' when has_table_privilege('authenticated', 'public.kl_portal_docs', 'select, insert, update, delete')
    or not (select relrowsecurity from pg_class where oid = to_regclass('public.kl_portal_docs')) then 'OPEN' else 'ok' end
union all select 'portal_doc_asks.form', case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'portal_doc_asks' and column_name = 'form') then 'ok' else 'MISSING' end
union all select 'the rules hold at RKS', case when (select bool_and(public._portal_rules_on(t.id)) from public.tenants t where t.company_kind = 'rks') then 'ok' else 'OFF' end
union all select 'and not at Fedrex', case when exists (select 1 from public.tenants t where t.company_kind = 'fedrex' and public._portal_rules_on(t.id)) then 'ON' else 'ok' end
union all select 'Kinetic has its switch', case when exists (select 1 from public.kl_settings s join public.tenants t on t.id = s.tenant_id where t.company_kind = 'kinetic' and s.key = 'portal_rules') then 'ok' else 'MISSING' end;
