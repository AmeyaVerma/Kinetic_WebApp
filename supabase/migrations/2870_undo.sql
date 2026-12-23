-- Undo 2870. confirmed_at and bank_txn_links.purchase_doc_id are kept (harmless); payment links stay as booking matches.
drop trigger if exists rks_invoice_approvals_purchase_docs on public.rks_invoice_approvals;
drop trigger if exists sales_purchase_docs_stamp on public.sales_purchase_docs;
drop function if exists public.purchase_doc_pay(uuid, text, numeric);
drop function if exists public.purchase_doc_payments(uuid, text);
drop function if exists public.tg_purchase_docs_on_approval();
drop function if exists public._purchase_doc_stamp();
drop function if exists public._purchase_doc_ready(uuid);
create or replace function public.purchase_docs_list(p_ff uuid default null, p_booking uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_open boolean := public._purchase_doc_may_open(); v_add boolean := public._purchase_doc_may_add(); v_link boolean := public.zoho_books_can_view();
begin
  if not v_open and not v_add then return jsonb_build_object('may_add', false, 'may_link', false, 'docs', '[]'::jsonb); end if;
  return jsonb_build_object('may_add', v_add, 'may_link', v_link, 'docs', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'invoice_id', d.invoice_id, 'invoice_ref', (select coalesce(i.erp_ref, i.invoice_no) from public.invoices i where i.id = d.invoice_id),
      'file_name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end,
      'path', case when v_open or d.uploaded_by = auth.uid() then d.path end,
      'vendor', case when v_open or d.uploaded_by = auth.uid() then d.vendor end, 'vendor_invoice_no', case when v_open or d.uploaded_by = auth.uid() then d.vendor_invoice_no end,
      'by', d.uploaded_by_name, 'at', d.created_at, 'may_remove', d.zoho_bill_id is null and (public.is_admin() or d.uploaded_by = auth.uid()),
      'zoho', case when d.zoho_bill_id is null then null when v_link then (select jsonb_build_object('id', z.zoho_id, 'number', z.number, 'party', z.party_name, 'status', z.status, 'currency', z.currency, 'total', z.total)
                 from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = d.zoho_bill_id) else jsonb_build_object('id', d.zoho_bill_id) end) order by d.created_at)
    from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null
     and ((p_ff is not null and d.ff_shipment_id = p_ff) or (p_booking is not null and d.booking_id = p_booking))), '[]'::jsonb));
end $$;
create or replace function public.purchase_doc_remove(p_doc uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_admin() or d.uploaded_by = auth.uid()) then raise exception 'Only the person who uploaded it or an Admin can remove it.' using errcode = 'insufficient_privilege'; end if;
  if d.zoho_bill_id is not null then raise exception 'It is linked to a Zoho bill. Unlink it first.' using errcode = 'restrict_violation'; end if;
  update public.sales_purchase_docs set removed_at = now(), removed_by = auth.uid() where id = d.id;
end $$;
