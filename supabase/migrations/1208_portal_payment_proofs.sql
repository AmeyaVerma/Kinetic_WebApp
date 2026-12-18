-- 1208 Payment proof files for "Tell RKS you have paid" (docs/PORTAL_PLAN.md, phase 3; pack screen R07).
--
-- A private bucket. Path: {tenant id}/payment-proofs/{invoice id}/{timestamp}_{file name}, the shape
-- rks_portal_report_payment (1202) already checks.
--   * A portal customer may upload only under its own company, and only for an invoice rks_portal_invoices() returns
--     to it (its own, published, not paid by staff yet). It may read back only files it uploaded itself.
--   * Staff of that company read every proof (Accounts checks it against the bank). Nobody updates or deletes from the
--     portal; staff tidy-up goes through the dashboard.
-- Needs 1200 to 1202 and 1204 (portal_role_can). Apply on a Supabase branch first and run 1208_proof.sql.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('portal-payment-proofs', 'portal-payment-proofs', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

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

drop policy if exists "portal-payment-proofs read" on storage.objects;
create policy "portal-payment-proofs read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'portal-payment-proofs'
    and (storage.foldername(name))[1] = public.auth_tenant_id()::text
    and (public.is_staff() or owner = auth.uid())
  );
