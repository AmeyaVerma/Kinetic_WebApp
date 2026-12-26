-- Undo 3523: a Kinetic proforma can be changed after it is sent, and the small checks are for RKS only. Undo 3524 first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.kyc_override_grant(uuid,text)', $a$case when public._small_check_rules(v_t) then ' (10 letters$a$, $b$case when public.is_rks_tenant(v_t) then ' (10 letters$b$],
    array['public.kyc_override_grant(uuid,text)', $a$(case when public._small_check_rules(v_t) then 10 else 3 end)$a$, $b$(case when public.is_rks_tenant(v_t) then 10 else 3 end)$b$],
    array['public.guard_rks_booking_values()', $a$public._small_check_rules(new.tenant_id)$a$, $b$public.is_rks_tenant(new.tenant_id)$b$],
    array['public.guard_gstin()', $a$public._small_check_rules(new.tenant_id)$a$, $b$public.is_rks_tenant(new.tenant_id)$b$],
    array['public.rks_no_zoho_item(text[],uuid[])', $a$public._zoho_item_rules(public.auth_tenant_id())$a$, $b$public.is_rks_tenant(public.auth_tenant_id())$b$],
    array['public.invoice_check(uuid)', $a$if public._zoho_item_rules(i.tenant_id) and i.type = 'AR' and i.zoho_invoice_id is null then$a$, $b$if public.is_rks_tenant(i.tenant_id) and i.type = 'AR' and i.zoho_invoice_id is null then$b$],
    array['public.invoice_check(uuid)', $a$case when public._small_check_rules(i.tenant_id) and exists$a$, $b$case when public.is_rks_tenant(i.tenant_id) and exists$b$],
    array['public.rks_invoice_approval_send(uuid,text,text)', $a$public._small_check_rules(i.tenant_id)$a$, $b$public.is_rks_tenant(i.tenant_id)$b$],
    array['public.rks_approver_settings_set(jsonb)', $a$public._proforma_lock_rules(v_t)$a$, $b$public.is_rks_tenant(v_t)$b$],
    array['public.rks_approver_settings()', $a$public._proforma_lock_rules(r.tenant_id)$a$, $b$public.is_rks_tenant(r.tenant_id)$b$],
    array['public.rks_invoice_approval_take_back(uuid)', $a$public._proforma_lock_rules(a.tenant_id)$a$, $b$public.is_rks_tenant(a.tenant_id)$b$],
    array['public._rks_appr_may_take_back(uuid)', $a$public._proforma_lock_rules(a.tenant_id)$a$, $b$public.is_rks_tenant(a.tenant_id)$b$],
    array['public.delete_invoice(uuid,text)', $a$if public._proforma_lock_rules(inv.tenant_id) and$a$, $b$if public.is_rks_tenant(inv.tenant_id) and$b$],
    array['public.save_invoice(jsonb)', $a$if v_kind = 'Proforma' and public._charge_list_rules(v_ten) then$a$, $b$if v_kind = 'Proforma' and public.is_rks_tenant(v_ten) then$b$],
    array['public.save_invoice(jsonb)', $a$    if public._proforma_lock_rules(v_ten) then
      select a.fingerprint$a$, $b$    if public.is_rks_tenant(v_ten) then
      select a.fingerprint$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3523: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public._proforma_lock_rules(uuid);
drop function if exists public._small_check_rules(uuid);
drop function if exists public._charge_list_rules(uuid);
drop function if exists public._zoho_item_rules(uuid);
delete from public.kl_settings where key = 'charges_from_list';
delete from public._functions_before where migration = 3523 and signature = '(done)';
