-- 2860 (Siddharth, 23 Dec): "it should be visible as a open purchase pdf to the admins while approving, so they can compare the sales and
-- purchase invoice". The purchase files kept with one sales invoice, for the approval screen (Admins, payables viewers, own uploads).
-- Undo: 2860_undo.sql.
create or replace function public.purchase_docs_for_invoice(p_invoice uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'file_name', d.file_name, 'path', d.path, 'vendor', d.vendor, 'vendor_invoice_no', d.vendor_invoice_no, 'by', d.uploaded_by_name, 'at', d.created_at) order by d.created_at), '[]'::jsonb)
    from public.sales_purchase_docs d
   where d.invoice_id = p_invoice and d.tenant_id = public.auth_tenant_id() and d.removed_at is null
     and (d.uploaded_by = auth.uid() or public._purchase_doc_may_open()) $$;
revoke all on function public.purchase_docs_for_invoice(uuid) from public, anon;
grant execute on function public.purchase_docs_for_invoice(uuid) to authenticated;
