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

------------------------------------------------------------ #6 REQ-055
-- Option lists that were typed into the code now live in one table, seeded with
-- today's values. Staff read them; only an Admin changes them. The app keeps the
-- same values as a fallback so a screen never opens with an empty dropdown.
create table if not exists public.option_lists (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id() references public.tenants(id),
  list_key text not null,
  value text not null,
  label text not null,
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, list_key, value)
);
alter table public.option_lists enable row level security;

drop policy if exists "read option_lists" on public.option_lists;
create policy "read option_lists" on public.option_lists for select
  using (tenant_id = public.auth_tenant_id() and public.is_staff());
drop policy if exists "admin writes option_lists" on public.option_lists;
create policy "admin writes option_lists" on public.option_lists for all
  using (tenant_id = public.auth_tenant_id() and public.is_admin())
  with check (tenant_id = public.auth_tenant_id() and public.is_admin());

drop trigger if exists option_lists_audit on public.option_lists;
create trigger option_lists_audit
  after insert or update or delete on public.option_lists
  for each row execute function public.audit_row_change();

insert into public.option_lists (tenant_id, list_key, value, label, sort)
select t.id, s.list_key, s.value, s.label, s.sort
from public.tenants t
cross join (values
  ('mnr_damage_codes', 'DT', 'Dent', 1),
  ('mnr_damage_codes', 'CU', 'Cut / puncture', 2),
  ('mnr_damage_codes', 'BR', 'Broken component', 3),
  ('mnr_damage_codes', 'CO', 'Corrosion', 4),
  ('mnr_damage_codes', 'BW', 'Bowed / warped', 5),
  ('mnr_damage_codes', 'GC', 'Gasket / seal damage', 6),
  ('mnr_panels', 'Front panel', 'Front panel', 1),
  ('mnr_panels', 'Rear panel', 'Rear panel', 2),
  ('mnr_panels', 'Left side', 'Left side', 3),
  ('mnr_panels', 'Right side', 'Right side', 4),
  ('mnr_panels', 'Roof', 'Roof', 5),
  ('mnr_panels', 'Floor', 'Floor', 6),
  ('mnr_panels', 'Doors', 'Doors', 7),
  ('mnr_panels', 'Corner castings', 'Corner castings', 8),
  ('leave_types', 'Casual', 'Casual', 1),
  ('leave_types', 'Sick', 'Sick', 2),
  ('leave_types', 'Earned', 'Earned', 3),
  ('leave_types', 'Loss of Pay', 'Loss of Pay', 4),
  ('quotation_modes', 'Sea FCL', 'Sea FCL', 1),
  ('quotation_modes', 'Sea LCL', 'Sea LCL', 2),
  ('quotation_modes', 'Air', 'Air', 3),
  ('quotation_modes', 'Road', 'Road', 4),
  ('quotation_modes', 'Multimodal', 'Multimodal', 5),
  ('vendor_roles', 'Carrier', 'Carrier', 1),
  ('vendor_roles', 'Customs', 'Customs', 2),
  ('vendor_roles', 'Trucking', 'Trucking', 3),
  ('vendor_roles', 'Warehousing', 'Warehousing', 4),
  ('vendor_roles', 'Insurance', 'Insurance', 5)
) as s(list_key, value, label, sort)
on conflict (tenant_id, list_key, value) do nothing;
