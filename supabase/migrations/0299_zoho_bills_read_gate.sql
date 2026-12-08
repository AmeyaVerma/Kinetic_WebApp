-- 0299 TEST 8 fix: the read rule on zoho_bills only asked "is staff", so a staff login with no ticks could read Zoho bills once rows exist.
-- It now asks the same question as the other Zoho money tables: the acc.zoho.view tick (Admin and Finance by default).
-- Checked at the same time (no change needed): zoho_vendor_links uses acc.zoho.view; the bank-matching tables from 0296 use acc.zoho.use, which is stricter
-- (and acc.zoho.use requires acc.zoho.view in the access catalogue), the same gate their functions use.
begin;
drop policy if exists read_zoho_bills on public.zoho_bills;
create policy read_zoho_bills on public.zoho_bills for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance'))));
commit;
