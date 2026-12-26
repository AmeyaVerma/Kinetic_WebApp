-- After 3720: every line should read ok. Catalog and switches only. RKS answers before and after are compared by tests/portal/kl-shared-db.sh.
select 'the rules are on at Kinetic' k, case when (select count(*) from public.kl_settings s join public.tenants t on t.id = s.tenant_id where t.company_kind = 'kinetic' and s.key in ('portal_rules', 'portal_money_roles') and s.value = 'true'::jsonb) = 2 then 'ok' else 'OFF' end v
union all select 'and at RKS', case when (select bool_and(public._portal_rules_on(t.id)) from public.tenants t where t.company_kind = 'rks') then 'ok' else 'OFF' end
union all select 'not at Fedrex', case when exists (select 1 from public.tenants t where t.company_kind = 'fedrex' and public._portal_rules_on(t.id)) then 'ON' else 'ok' end
union all select s, case when to_regprocedure('public.' || s) is null then 'MISSING' when (select prosrc from pg_proc where oid = to_regprocedure('public.' || s)) like '%stub 3700%' then 'EMPTY'
    when has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'OPEN' else 'ok' end
  from (values ('_kl_portal_rows()'), ('_kl_portal_booking(text)'), ('_kl_portal_docs()'), ('_kl_portal_doc_file(uuid)'), ('_kl_portal_drafts()'), ('_kl_portal_decide_draft(uuid,boolean,text)'),
               ('_kl_portal_boxes()'), ('_kl_portal_sheet()'), ('_kl_do_ask_state(uuid,uuid)')) x(s);
