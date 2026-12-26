-- Undo 3758: these switches go off at Kinetic, so every part of it stops there at once; no weekly check and no morning summary is made for Kinetic either.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
update public.kl_settings s set value = 'false', updated_at = now() from public.tenants t
 where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key in ('purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check');
update public.rks_check_settings set weekly_on = false, morning_on = false where tenant_id in (select id from public.tenants where company_kind = 'kinetic');
delete from public._functions_before where migration = 3758;
notify pgrst, 'reload schema';
