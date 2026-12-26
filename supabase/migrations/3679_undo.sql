-- Undo 3679: the switches of this package go off at Kinetic, so every part of it stops there at once.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3679 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3679;
drop function if exists public._zoho_item_no(uuid, text, text);
update public.kl_settings s set value = 'false', updated_at = now() from public.tenants t
 where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key in ('purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check');
notify pgrst, 'reload schema';
