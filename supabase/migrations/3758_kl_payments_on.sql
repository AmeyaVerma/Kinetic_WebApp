-- A second run stops here and changes nothing; 3758_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3758 and signature = '(done)') then raise exception '3758 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3758: the switches of payments, line invoices and papers (3660 to 3679) go on at Kinetic. They stood in 3679 and were on while the old site was still live; now they are held back with the
--   other switch files and run once the new screens are there. nv_freight_certificate, nv_icd_no_cfs and zoho_open_list stay off.
--   With them go Kinetic's weekly check (3626) and morning summary (3629): their pages are in the new site only.
insert into public.kl_settings (tenant_id, key, value, note)
select t.id, k, 'true', 'Payments and papers: ' || replace(k, '_', ' ') from public.tenants t, unnest(array['purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check']) k
 where t.company_kind = 'kinetic' on conflict (tenant_id, key) do update set value = 'true', updated_at = now();
update public.rks_check_settings set weekly_on = true, morning_on = true where tenant_id in (select id from public.tenants where company_kind = 'kinetic');

insert into public._functions_before (migration, signature, body) values (3758, '(done)', 'select 1');
notify pgrst, 'reload schema';
