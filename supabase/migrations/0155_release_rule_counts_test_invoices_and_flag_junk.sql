-- P0 item 4 (audit): the release panel said "nothing is holding the release" for ZZTEST-FF-1 even though its Tax Invoice
-- ERP-0001 is unpaid. The rule skipped any invoice flagged is_test, so a test shipment could never prove the rule.
-- An unpaid ERP-made Tax Invoice now holds the release of ITS OWN booking or shipment whether or not it is a test record.
-- (Test records are still kept out of lists, totals and KPIs; this only concerns the release of that one booking/shipment.)
create or replace function public.unpaid_release_invoices(p_booking uuid, p_ff uuid) returns table (id uuid, erp_ref text, zoho_invoice_number text, total numeric, currency text)
language sql stable security definer set search_path to 'public' as $$
  select i.id, i.erp_ref, i.zoho_invoice_number, i.grand_total, i.currency from public.invoices i
   where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice'
     and coalesce(i.status, '') not in ('Cancelled', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid'
     and ((p_booking is not null and i.booking_id = p_booking) or (p_ff is not null and i.ff_shipment_id = p_ff))
$$;
revoke all on function public.unpaid_release_invoices(uuid, uuid) from public, anon;
grant execute on function public.unpaid_release_invoices(uuid, uuid) to authenticated;

-- P0 item 7 (audit): two junk freight shipments typed in by hand ("ffffffffff to JAW", "jjjjj to j") sit in the live
-- Kinetic list as real records. They are flagged as test records (not deleted), so they leave every list and total but
-- can still be shown by an Admin. Matched by exact reference and tenant; any other row is untouched.
update public.ff_shipments
   set is_test = true
 where ref in ('KINFF-0034', 'KINFF-0035')
   and tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
