-- 0871 (Siddharth 149): the Bin shows who deleted each record.
-- File only: NOT applied. Run by Ameya when he chooses, as one transaction.
-- bin_list() gains one last column, deleted_by_name. The return type changes, so the function is dropped and made again,
-- with the same rows, the same order and the same access check as 0285 (settings.safety_bin.view, Admin by default).
-- Until this runs, the Bin page shows "—" in the Deleted by column.
begin;

drop function if exists public.bin_list();

create function public.bin_list()
returns table (kind text, id uuid, label text, detail text, deleted_at timestamptz, deleted_reason text, deleted_by_name text)
language sql stable security definer set search_path to 'public' as $$
  select * from (
    select 'booking'::text, f.id, f.ref, coalesce(f.customer_name, ''), f.deleted_at, f.deleted_reason,
           (select p.name from public.profiles p where p.id = f.deleted_by)
      from public.ff_shipments f
     where f.tenant_id = public.auth_tenant_id() and f.deleted_at is not null
    union all
    select 'invoice', i.id, coalesce(i.erp_ref, i.invoice_no), i.doc_kind || ' · ' || coalesce(i.party_name, ''), i.deleted_at, i.delete_reason,
           nullif(i.deleted_by, '')
      from public.invoices i
     where i.tenant_id = public.auth_tenant_id() and i.deleted_at is not null
    union all
    select 'document', d.id, d.file_name, d.slot, d.deleted_at, d.delete_reason,
           coalesce(nullif(d.deleted_by_name, ''), (select p.name from public.profiles p where p.id = d.deleted_by))
      from public.ff_doc_files d
     where d.tenant_id = public.auth_tenant_id() and d.deleted_at is not null
  ) x(kind, id, label, detail, deleted_at, deleted_reason, deleted_by_name)
  where public.acc_gate('settings.safety_bin.view', public.auth_role() = 'admin') order by deleted_at desc
$$;

revoke all on function public.bin_list() from public, anon;
grant execute on function public.bin_list() to authenticated;

commit;
