-- 0893 (Siddharth 119): a customer's "Bookings & statement" tab reads bookings and statement from ONE function, the same
-- booking rows the Overview uses, so the two tabs can no longer disagree (Overview 5 bookings, this tab 0 as Admin).
-- File only: NOT applied. No begin/commit inside, so the rolled-back proof can wrap it.
-- Security invoker: RLS decides which rows come back. Admin sees every sales document (Proforma, Tax Invoice, notes, paid and
-- unpaid); someone with acc.invoice_amounts.view sees issued ones; anyone else gets the bookings and no statement (null).
-- Until this runs, the screen falls back to rks_customer_360 for the bookings and reads invoices directly.

create or replace function public.rks_customer_account(p_party uuid) returns jsonb
language plpgsql stable security invoker set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_b jsonb; v_s jsonb := null; v_admin boolean := public.is_admin();
begin
  if v_t is null or p_party is null or not public.is_rks_tenant(v_t) then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.ref desc), '[]'::jsonb) into v_b from (
    select f.id, f.ref, f.booking_type, f.lc_stage, coalesce(f.lc_closed, false) as closed, f.port_of_loading as pol, f.destination as pod,
           coalesce(f.pol_etd, f.etd) as etd, f.created_at, f.workflow_status
      from public.ff_shipments f
     where f.tenant_id = v_t and f.booking_party_id = p_party and f.deleted_at is null and not f.is_test and f.parent_id is null
     order by f.ref desc limit 300) x;
  if v_admin or public.can('acc.invoice_amounts.view') then
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'no', coalesce(i.erp_ref, i.zoho_invoice_number, i.invoice_no), 'kind', i.doc_kind,
             'date', i.invoice_date, 'due', i.due_date, 'currency', i.currency, 'total', i.grand_total, 'total_inr', i.total_inr,
             'status', i.status, 'paid_at', i.paid_at, 'paid', i.paid_amount, 'ff_shipment_id', i.ff_shipment_id) order by i.invoice_date desc, i.created_at desc), '[]'::jsonb) into v_s
      from public.invoices i
     where i.tenant_id = v_t and i.party_id = p_party and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false)
       and (v_admin or coalesce(i.status, '') not in ('Draft'));
  end if;
  return jsonb_build_object('bookings', v_b, 'statement', v_s);
end $$;
revoke all on function public.rks_customer_account(uuid) from public, anon;
grant execute on function public.rks_customer_account(uuid) to authenticated;
