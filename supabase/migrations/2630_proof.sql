-- Proof for 2630. Every row should say ok.
select 'check_1 tick_ff_step lets a Proforma count at RKS' as check,
  case when pg_get_functiondef('public.tick_ff_step(uuid,uuid,date,text)'::regprocedure) like '%is_rks_tenant(s.tenant_id)%'
        and pg_get_functiondef('public.tick_ff_step(uuid,uuid,date,text)'::regprocedure) like '%doc_kind = ''Proforma''%' then 'ok' else 'FAIL' end as result
union all
select 'check_4 a Proforma must be approved (or made before the approvals)',
  case when pg_get_functiondef('public.tick_ff_step(uuid,uuid,date,text)'::regprocedure) like '%_rks_appr_ok(i.id, ''Proforma'')%' then 'ok' else 'FAIL' end
union all
select 'check_2 Kinetic keeps the Tax Invoice message',
  case when pg_get_functiondef('public.tick_ff_step(uuid,uuid,date,text)'::regprocedure) like '%No invoice has been issued for this booking yet. Issue the invoice first%' then 'ok' else 'FAIL' end
union all
select 'check_3 security definer and search_path kept',
  case when p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=public%' then 'ok' else 'FAIL' end
  from pg_proc p where p.oid = 'public.tick_ff_step(uuid,uuid,date,text)'::regprocedure;
