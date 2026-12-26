-- After 3470: every line should read ok. Catalog only, reads no customer data. The behaviour test is tests/portal/pay-db.sh.
with f(s) as (values ('rks_portal_payable()'), ('rks_portal_bank()'), ('rks_portal_report_payments(jsonb,date,text,text)'), ('rks_payment_report_reject(uuid,text)'),
                     ('rks_hbl_draft_reviews(uuid)'), ('rks_hbl_draft_mail_tick(uuid,boolean)'))
select s k, case when to_regprocedure('public.' || s) is null then 'MISSING'
                 when not has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'NOT GRANTED'
                 when has_function_privilege('anon', to_regprocedure('public.' || s), 'execute') then 'OPEN TO VISITORS' else 'ok' end v from f
union all select p.proname || ' carries 3470', case when p.prosrc like '%3470%' then 'ok' else 'MISSING' end from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('approve_ff_doc_file', 'rks_portal_decide_hbl_draft', 'rks_send_hbl_draft_to_portal', 'tg_period_lock')
union all select 'internal helper is closed', case when has_function_privilege('authenticated', 'public._portal_report_open(uuid)', 'execute') then 'OPEN' else 'ok' end;
