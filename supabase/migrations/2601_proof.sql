-- Proof for 2601 (read only). Every row should say ok.
select 'Kinetic allowed in ' || p.proname as check,
  case when pg_get_functiondef(p.oid) ~ 'not public\._rks_pay_rules\(v_t\)' and pg_get_functiondef(p.oid) !~ 'is_rks_tenant\(v_t\)' then 'ok' else 'FAIL' end as result
from pg_proc p join pg_namespace s on s.oid = p.pronamespace
where s.nspname = 'public' and p.proname in ('fin_staff_ar', 'fin_staff_ap', 'fin_staff_receipts', 'fin_zoho_late', 'zoho_bank_lines_staff')
union all
select 'backup holds the 5 old definitions', case when (select count(*) from public._kl_2601_backup) = 5 then 'ok' else 'FAIL' end;
