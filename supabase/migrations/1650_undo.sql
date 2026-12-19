-- Undo 1650: drops the Kinetic portal additions (the audit_log actions added in F0 stay: 1620 needs them) and puts the 1208 proof-bucket insert rule back (RKS invoices only).
begin;
drop function if exists public.kl_customer_lifecycle(uuid);
drop function if exists public.kl_customer_lifecycle_keys();
drop function if exists public.kl_customer_receipts();
drop function if exists public.kl_customer_detention(uuid);
drop function if exists public._kl_dnd_running(uuid, uuid);
drop function if exists public.kl_agent_my_agreement();
drop function if exists public.portal_staff_agent_login_precheck(uuid, text, text, text);
drop function if exists public.portal_staff_agent_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean);
drop function if exists public.portal_staff_agent_logins(uuid);
drop function if exists public.kl_portal_company();
drop function if exists public.kl_portal_report_payment(uuid, date, numeric, text, text);
drop policy if exists "portal-payment-proofs insert" on storage.objects;
create policy "portal-payment-proofs insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'portal-payment-proofs'
    and public.portal_kind() = 'customer'
    and public.portal_role_can('accounts')
    and (storage.foldername(name))[1] = public.auth_tenant_id()::text
    and (storage.foldername(name))[2] = 'payment-proofs'
    and public.try_uuid((storage.foldername(name))[3]) in (select x.id from public.rks_portal_invoices() x where x.paid_at is null)
  );
drop function if exists public.kl_portal_unpaid_invoice_ids();
commit;
