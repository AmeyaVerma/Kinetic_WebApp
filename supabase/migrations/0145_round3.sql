-- Round 3 (docs/briefs/ROUND3.md). One batch; sections are added item by item.

------------------------------------------------------------ #1 REQ-037/150
-- The app uploads RKS shipment documents to an `ff-documents` bucket and records
-- them in `ff_documents`. Migration 0009 was never applied, so neither exists and
-- every upload fails. Create both, private, company-scoped, staff writers only,
-- with the same 10 MB / PDF JPG PNG XLSX limit as the other buckets.

create table if not exists public.ff_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  doc_type text not null,
  status text not null default 'pending',
  storage_path text,
  uploaded_by text,
  uploaded_at timestamptz
);
create index if not exists ff_documents_shipment_idx on public.ff_documents (ff_shipment_id);
alter table public.ff_documents enable row level security;

drop policy if exists "read ff_documents" on public.ff_documents;
create policy "read ff_documents" on public.ff_documents for select
  using (tenant_id = public.auth_tenant_id() and public.can_read_ff());

drop policy if exists "write ff_documents" on public.ff_documents;
create policy "write ff_documents" on public.ff_documents for all
  using (tenant_id = public.auth_tenant_id() and (public.can_write_ff() or public.can_write_documents()))
  with check (tenant_id = public.auth_tenant_id() and (public.can_write_ff() or public.can_write_documents()));

drop trigger if exists ff_documents_audit on public.ff_documents;
create trigger ff_documents_audit
  after insert or update or delete on public.ff_documents
  for each row execute function public.audit_row_change();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ff-documents', 'ff-documents', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types,
  public = false;

-- path is {ff_shipment id}/{doc type}/{file}
drop policy if exists "ff-documents read" on storage.objects;
create policy "ff-documents read" on storage.objects for select
  using (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and public.can_read_ff());

drop policy if exists "ff-documents insert" on storage.objects;
create policy "ff-documents insert" on storage.objects for insert
  with check (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and (public.can_write_ff() or public.can_write_documents()));

drop policy if exists "ff-documents update" on storage.objects;
create policy "ff-documents update" on storage.objects for update
  using (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and (public.can_write_ff() or public.can_write_documents()));

drop policy if exists "ff-documents delete" on storage.objects;
create policy "ff-documents delete" on storage.objects for delete
  using (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and (public.can_write_ff() or public.can_write_documents()));
