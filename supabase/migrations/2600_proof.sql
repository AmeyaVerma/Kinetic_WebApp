-- Proof for 2600 (read only). Every row should say ok.
select 'helper: RKS and Kinetic on, Fedrex off' as check,
  case when bool_and(case when t.name ilike 'rks%' or public.kl_tenant(t.id) then public._rks_pay_rules(t.id) else not public._rks_pay_rules(t.id) end)
       then 'ok' else 'FAIL' end as result
from public.tenants t
union all
select 'no RKS-only test left in ' || p.proname,
  case when pg_get_functiondef(p.oid) ~ 'public\.(_rks_tenant|is_rks_tenant)\(' then 'FAIL' else 'ok' end
from pg_proc p join pg_namespace s on s.oid = p.pronamespace
where s.nspname = 'public' and p.proname in ('_rks_receipt_blocker', 'rks_make_receipt', 'guard_rks_receipt', 'record_receipt', 'rks_tax_invoice_check',
  'rks_tax_override', 'rks_tds_letter_paid_trg', 'create_tax_invoice', 'rks_receipts_report', 'rks_pay_gaps')
union all
select 'receipt number uses the company prefix',
  case when pg_get_functiondef('public.rks_make_receipt(uuid)'::regprocedure) ~ '_doc_prefix\(inv\.tenant_id\) \|\| ''R''' then 'ok' else 'FAIL' end
union all
select 'Kinetic prefix is KL, RKS prefix is RKS',
  case when bool_and(case when t.name ilike 'rks%' then public._doc_prefix(t.id) = 'RKS' when public.kl_tenant(t.id) then public._doc_prefix(t.id) = 'KL' else true end)
       then 'ok' else 'FAIL' end
from public.tenants t
union all
select 'backup holds the 10 old definitions', case when (select count(*) from public._kl_2600_backup) = 10 then 'ok' else 'FAIL' end;
