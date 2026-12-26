-- A second run stops here and changes nothing; 3659_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3659 and signature = '(done)') then raise exception '3659 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3659 The money switches of round two are turned on for Kinetic. Run it last of 3640 to 3659. Each can be turned off by itself: set its row in kl_settings to false.
--   RKS has them all already; Fedrex has no row and stays off.
do $x$ declare n int; begin
  update public.kl_settings s set value = 'true'::jsonb, updated_by = 'migration 3659', updated_at = now()
   where s.key in ('nv_profit', 'freight_profit', 'finance_nvocc', 'owed_one_figure', 'unbilled_one_list', 'rates_missing', 'freight_soa', 'money_screens', 'customer_summary_nvocc', 'enquiry_calls')
     and s.tenant_id in (select t.id from public.tenants t where t.company_kind = 'kinetic');
  get diagnostics n = row_count;
  if n <> 10 then raise exception '3659: % switches found for Kinetic, 10 expected', n; end if;
end $x$;

insert into public._functions_before (migration, signature, body) values (3659, '(done)', 'select 1');
notify pgrst, 'reload schema';
