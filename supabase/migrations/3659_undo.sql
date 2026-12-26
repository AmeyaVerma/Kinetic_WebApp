-- Undo 3659: the money switches are off at Kinetic again; the screens and figures are as before round two.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
update public.kl_settings s set value = 'false'::jsonb, updated_by = 'migration 3620', updated_at = now()
 where s.key in ('nv_profit', 'freight_profit', 'finance_nvocc', 'owed_one_figure', 'unbilled_one_list', 'rates_missing', 'freight_soa', 'money_screens', 'customer_summary_nvocc', 'enquiry_calls')
   and s.tenant_id in (select t.id from public.tenants t where t.company_kind = 'kinetic');
delete from public._functions_before where migration = 3659;
notify pgrst, 'reload schema';
