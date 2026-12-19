-- Proof 2060 (read only): every line should say true.
select 'table exists' as check, to_regclass('public.invoice_receipt_docs') is not null as ok
union all select 'rls on', relrowsecurity from pg_class where oid = 'public.invoice_receipt_docs'::regclass
union all select 'fn exists', to_regprocedure('public.rks_make_receipt(uuid)') is not null
union all select 'paid RKS tax invoice passes',
  public._rks_receipt_blocker((select i.id from public.invoices i where public.is_rks_tenant(i.tenant_id) and i.doc_kind = 'Tax Invoice' and i.status = 'Paid' and i.deleted_at is null limit 1)) is null
union all select 'proforma refused',
  coalesce(public._rks_receipt_blocker((select i.id from public.invoices i where public.is_rks_tenant(i.tenant_id) and i.doc_kind = 'Proforma' and i.deleted_at is null limit 1)), '') like 'A receipt is made only after%'
union all select 'unpaid tax invoice refused',
  coalesce(public._rks_receipt_blocker((select i.id from public.invoices i where public.is_rks_tenant(i.tenant_id) and i.doc_kind = 'Tax Invoice' and i.status <> 'Paid' and i.deleted_at is null limit 1)), '') like '%status is Paid%';
