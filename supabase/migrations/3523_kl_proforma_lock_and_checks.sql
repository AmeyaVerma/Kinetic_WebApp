-- A second run stops here and changes nothing; 3523_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3523 and signature = '(done)') then raise exception '3523 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3523 (F123, F133, F134, F145, F188, D13). Kinetic freight and NVOCC proformas, as at RKS (3313, 3314, 3317), one named test for each feature:
--  * _proforma_lock_rules: locked once sent, Take back also after the approval, no delete while sent; the approvers' card with Mark away and the stand-in;
--  * _small_check_rules: 10 letter reasons (a proforma sent with something to put right, KYC), the GSTIN check letter, booking values, "no SAC code" is something to put right;
--  * _charge_list_rules: charges only from the Invoice items list. PREPARED, OFF: it starts when an Admin turns on "Charges only from the Invoice items list" in Settings, NVOCC rules, and
--    never while the list is empty;
--  * _zoho_item_rules: "No Zoho item" while the invoice is made. Starts by itself once Kinetic's Zoho items are in.
-- RKS: every test says yes, as before. Fedrex: no, as before.

create or replace function public._proforma_lock_rules(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select public.is_rks_tenant(p_tenant) or public.kl_tenant(p_tenant) $$;
create or replace function public._small_check_rules(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select public.is_rks_tenant(p_tenant) or public.kl_tenant(p_tenant) $$;
create or replace function public._charge_list_rules(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_rks_tenant(p_tenant) or (public.kl_tenant(p_tenant) and exists (select 1 from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'charges_from_list' and s.value::text = 'true')
    and exists (select 1 from public.invoice_items i where i.tenant_id = p_tenant and i.active)) $$;
create or replace function public._zoho_item_rules(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_rks_tenant(p_tenant) or (public.kl_tenant(p_tenant) and exists (select 1 from public.zoho_items z where z.tenant_id = p_tenant)) $$;
revoke all on function public._proforma_lock_rules(uuid), public._small_check_rules(uuid), public._charge_list_rules(uuid), public._zoho_item_rules(uuid) from public, anon, authenticated;
grant execute on function public._small_check_rules(uuid) to authenticated; -- guard_gstin runs as the person who saves the customer
insert into public.kl_settings (tenant_id, key, value, note) select s.tenant_id, 'charges_from_list', 'false'::jsonb, 'Every charge on a proforma is picked from the Invoice items list, with its SAC code. Fill the list first: while it is empty this does nothing.'
  from public.kl_settings s where s.key = 'kinetic_rules' on conflict do nothing;
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.save_invoice(jsonb)', $a$    if public.is_rks_tenant(v_ten) then
      select a.fingerprint$a$, $b$    if public._proforma_lock_rules(v_ten) then
      select a.fingerprint$b$],
    array['public.save_invoice(jsonb)', $a$if v_kind = 'Proforma' and public.is_rks_tenant(v_ten) then$a$, $b$if v_kind = 'Proforma' and public._charge_list_rules(v_ten) then$b$],
    array['public.delete_invoice(uuid,text)', $a$if public.is_rks_tenant(inv.tenant_id) and$a$, $b$if public._proforma_lock_rules(inv.tenant_id) and$b$],
    array['public._rks_appr_may_take_back(uuid)', $a$public.is_rks_tenant(a.tenant_id)$a$, $b$public._proforma_lock_rules(a.tenant_id)$b$],
    array['public.rks_invoice_approval_take_back(uuid)', $a$public.is_rks_tenant(a.tenant_id)$a$, $b$public._proforma_lock_rules(a.tenant_id)$b$],
    array['public.rks_approver_settings()', $a$public.is_rks_tenant(r.tenant_id)$a$, $b$public._proforma_lock_rules(r.tenant_id)$b$],
    array['public.rks_approver_settings_set(jsonb)', $a$public.is_rks_tenant(v_t)$a$, $b$public._proforma_lock_rules(v_t)$b$],
    array['public.rks_invoice_approval_send(uuid,text,text)', $a$public.is_rks_tenant(i.tenant_id)$a$, $b$public._small_check_rules(i.tenant_id)$b$],
    array['public.invoice_check(uuid)', $a$case when public.is_rks_tenant(i.tenant_id) and exists$a$, $b$case when public._small_check_rules(i.tenant_id) and exists$b$],
    array['public.invoice_check(uuid)', $a$if public.is_rks_tenant(i.tenant_id) and i.type = 'AR' and i.zoho_invoice_id is null then$a$, $b$if public._zoho_item_rules(i.tenant_id) and i.type = 'AR' and i.zoho_invoice_id is null then$b$],
    array['public.rks_no_zoho_item(text[],uuid[])', $a$public.is_rks_tenant(public.auth_tenant_id())$a$, $b$public._zoho_item_rules(public.auth_tenant_id())$b$],
    array['public.guard_gstin()', $a$public.is_rks_tenant(new.tenant_id)$a$, $b$public._small_check_rules(new.tenant_id)$b$],
    array['public.guard_rks_booking_values()', $a$public.is_rks_tenant(new.tenant_id)$a$, $b$public._small_check_rules(new.tenant_id)$b$],
    array['public.kyc_override_grant(uuid,text)', $a$(case when public.is_rks_tenant(v_t) then 10 else 3 end)$a$, $b$(case when public._small_check_rules(v_t) then 10 else 3 end)$b$],
    array['public.kyc_override_grant(uuid,text)', $a$case when public.is_rks_tenant(v_t) then ' (10 letters$a$, $b$case when public._small_check_rules(v_t) then ' (10 letters$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3523: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

insert into public._functions_before (migration, signature, body) values (3523, '(done)', 'select 1');
