-- RKS Phase 5: Documents.
--  A. company_settings: registered office, the documents desk email, and the document letterhead logo (no tagline).
--  B. New optional booking fields (HBL no., IGM no./date/item no., free days, net weight, B/L date), protected by the edit rule.
--  C. Containers of a booking (the CAN and the Freight Certificate list them).
--  D. Document files: ten slots per booking, every upload a new version, private per-company storage (20 MB), soft delete by Admin only.
--  E. Issued documents (CAN, Freight Certificate): next number per company per financial year with no gaps, locked versions, revisions.
-- Files and numbers are written ONLY by the functions below; the tables have no direct write rule.

------------------------------------------------------------ A. Company details used on documents
alter table public.company_settings
  add column if not exists registered_office text,
  add column if not exists docs_email text,
  add column if not exists doc_logo_path text;
update public.company_settings cs
   set registered_office = coalesce(cs.registered_office, 'J-1203, Jal Vayu Vihar, Ph 1, Pl-20, Sec-20, Kharghar, Panvel, Raigad 410210'),
       docs_email = coalesce(cs.docs_email, 'pricing@rks-global.com')
  from public.tenants t
 where t.id = cs.tenant_id and t.name ilike 'rks%';

------------------------------------------------------------ B. New booking fields
alter table public.ff_shipments
  add column if not exists hbl_no text,
  add column if not exists igm_no text,
  add column if not exists igm_date date,
  add column if not exists igm_item_no text,
  add column if not exists free_days integer check (free_days is null or free_days >= 0),
  add column if not exists net_weight_kg numeric,
  add column if not exists bl_date date;

-- The edit rule (0159) now also protects the new details.
create or replace function public.guard_ff_booking_edit() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare o jsonb; n jsonb;
begin
  if auth.uid() is null or public.auth_role() in ('admin','documentation') then return new; end if;
  o := jsonb_build_object('customer_id',old.customer_id,'customer_name',old.customer_name,'booking_party_id',old.booking_party_id,
    'shipper',old.shipper,'shipper_party_id',old.shipper_party_id,'consignee',old.consignee,'consignee_party_id',old.consignee_party_id,
    'notify_party',old.notify_party,'notify_party_id',old.notify_party_id,'origin',old.origin,'origin_port_id',old.origin_port_id,
    'port_of_loading',old.port_of_loading,'port_of_loading_id',old.port_of_loading_id,'destination',old.destination,'destination_port_id',old.destination_port_id,
    'incoterm',old.incoterm,'booking_type',old.booking_type,'commodity',old.commodity,'hs_code',old.hs_code,'packages',old.packages,'package_type',old.package_type,
    'gross_weight_kg',old.gross_weight_kg,'volume_m3',old.volume_m3,'vessel_name',old.vessel_name,'voyage_no',old.voyage_no,
    'pol_eta',old.pol_eta,'pol_etd',old.pol_etd,'pod_eta',old.pod_eta,'line_id',old.line_id,'line_name',old.line_name,'line_booking_no',old.line_booking_no,
    'agent_ref',old.agent_ref,'agent_name',old.agent_name,'agent_contact',old.agent_contact,'hbl_freight_terms',old.hbl_freight_terms,'mbl_freight_terms',old.mbl_freight_terms,
    'mode',old.mode,'mbl_no',old.mbl_no,'carrier_booking_ref',old.carrier_booking_ref,'surveyor_name',old.surveyor_name,'empty_container_yard_origin',old.empty_container_yard_origin,
    'hbl_no',old.hbl_no,'igm_no',old.igm_no,'igm_date',old.igm_date,'igm_item_no',old.igm_item_no,'free_days',old.free_days,'net_weight_kg',old.net_weight_kg,'bl_date',old.bl_date);
  n := jsonb_build_object('customer_id',new.customer_id,'customer_name',new.customer_name,'booking_party_id',new.booking_party_id,
    'shipper',new.shipper,'shipper_party_id',new.shipper_party_id,'consignee',new.consignee,'consignee_party_id',new.consignee_party_id,
    'notify_party',new.notify_party,'notify_party_id',new.notify_party_id,'origin',new.origin,'origin_port_id',new.origin_port_id,
    'port_of_loading',new.port_of_loading,'port_of_loading_id',new.port_of_loading_id,'destination',new.destination,'destination_port_id',new.destination_port_id,
    'incoterm',new.incoterm,'booking_type',new.booking_type,'commodity',new.commodity,'hs_code',new.hs_code,'packages',new.packages,'package_type',new.package_type,
    'gross_weight_kg',new.gross_weight_kg,'volume_m3',new.volume_m3,'vessel_name',new.vessel_name,'voyage_no',new.voyage_no,
    'pol_eta',new.pol_eta,'pol_etd',new.pol_etd,'pod_eta',new.pod_eta,'line_id',new.line_id,'line_name',new.line_name,'line_booking_no',new.line_booking_no,
    'agent_ref',new.agent_ref,'agent_name',new.agent_name,'agent_contact',new.agent_contact,'hbl_freight_terms',new.hbl_freight_terms,'mbl_freight_terms',new.mbl_freight_terms,
    'mode',new.mode,'mbl_no',new.mbl_no,'carrier_booking_ref',new.carrier_booking_ref,'surveyor_name',new.surveyor_name,'empty_container_yard_origin',new.empty_container_yard_origin,
    'hbl_no',new.hbl_no,'igm_no',new.igm_no,'igm_date',new.igm_date,'igm_item_no',new.igm_item_no,'free_days',new.free_days,'net_weight_kg',new.net_weight_kg,'bl_date',new.bl_date);
  if o is distinct from n then
    raise exception 'Only Documentation and Admin can edit a booking.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

------------------------------------------------------------ C. Containers of a booking
create table if not exists public.ff_containers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  container_no text not null,
  size_type text,
  seal_no text,
  packages text,
  gross_weight_kg numeric,
  net_weight_kg numeric,
  description text,
  created_at timestamptz not null default now()
);
create index if not exists ff_containers_shipment_idx on public.ff_containers (ff_shipment_id);
alter table public.ff_containers enable row level security;
drop policy if exists "read ff containers" on public.ff_containers;
create policy "read ff containers" on public.ff_containers for select using (tenant_id = public.auth_tenant_id() and (select public.can_read_ff()));
drop policy if exists "write ff containers" on public.ff_containers;
create policy "write ff containers" on public.ff_containers for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','ops','sales','documentation'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','ops','sales','documentation'));
drop trigger if exists ff_containers_audit on public.ff_containers;
create trigger ff_containers_audit after insert or update or delete on public.ff_containers for each row execute function public.audit_row_change();

------------------------------------------------------------ D. Document files (ten slots, versions)
create table if not exists public.ff_doc_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  slot text not null check (slot in ('MBL','HBL','VGM','CLP','SHIPPING_BILL','DO','CAN','FREIGHT_CERT','OFFLOADING_LETTER','CI_PL')),
  version integer not null,
  kind text not null default 'upload' check (kind in ('upload','issued')),
  file_name text not null,
  content_type text,
  size_bytes bigint,
  storage_path text not null,
  doc_number text,
  revision integer,
  locked boolean not null default false,
  payload jsonb,
  uploaded_by uuid,
  uploaded_by_name text,
  uploaded_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid,
  deleted_by_name text,
  delete_reason text,
  unique (ff_shipment_id, slot, version)
);
create index if not exists ff_doc_files_shipment_idx on public.ff_doc_files (ff_shipment_id);
alter table public.ff_doc_files enable row level security;
drop policy if exists "read ff doc files" on public.ff_doc_files;
create policy "read ff doc files" on public.ff_doc_files for select
  using (tenant_id = public.auth_tenant_id() and (select public.can_read_ff()) and deleted_at is null);
-- no insert/update/delete rule on purpose
drop trigger if exists ff_doc_files_audit on public.ff_doc_files;
create trigger ff_doc_files_audit after insert or update on public.ff_doc_files for each row execute function public.audit_row_change();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ff-doc-files', 'ff-doc-files', false, 20971520, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types, public = false;
-- path is <company id>/<booking id>/<slot>/<file>; a file is readable only inside its own company, by signed URL
drop policy if exists "ff-doc-files read" on storage.objects;
create policy "ff-doc-files read" on storage.objects for select
  using (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and public.can_read_ff());
drop policy if exists "ff-doc-files insert" on storage.objects;
create policy "ff-doc-files insert" on storage.objects for insert
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and public.auth_role() in ('admin','ops','documentation'));
-- no update or delete rule: a stored file is never overwritten or removed

create or replace function public.add_ff_doc_file(p_ff uuid, p_slot text, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_ver int; v_me text;
begin
  if public.auth_role() not in ('admin','ops','documentation') then
    raise exception 'Only Operations, Documentation and Admin can upload documents.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_slot = 'CAN' and s.booking_type is distinct from 'Import' then raise exception 'A Cargo Arrival Notice belongs to an Import booking.' using errcode = 'restrict_violation'; end if;
  if p_path not like public.auth_tenant_id()::text || '/' || p_ff::text || '/%' then raise exception 'That file path is not allowed.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_size, 0) > 20971520 then raise exception 'A file can be at most 20 MB.' using errcode = 'check_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf','image/jpeg','image/png') then raise exception 'Only PDF, JPG or PNG files can be uploaded.' using errcode = 'check_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = p_slot;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name)
  values (s.tenant_id, p_ff, p_slot, v_ver, 'upload', p_name, p_type, p_size, p_path, auth.uid(), coalesce(v_me, 'Staff'));
  return v_ver;
end $$;
revoke all on function public.add_ff_doc_file(uuid, text, text, text, bigint, text) from public, anon;
grant execute on function public.add_ff_doc_file(uuid, text, text, text, bigint, text) to authenticated;

create or replace function public.delete_ff_doc_file(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can delete a document.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to delete a document.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_doc_files set deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = coalesce(v_me, 'Admin'), delete_reason = trim(p_reason)
   where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.delete_ff_doc_file(uuid, text) from public, anon;
grant execute on function public.delete_ff_doc_file(uuid, text) to authenticated;

------------------------------------------------------------ E. Issued documents: numbers without gaps, locked versions, revisions
-- The number the next NEW document of this kind would take. Looking does not take it.
create or replace function public.ff_doc_number_preview(p_kind text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare v_series text; v_code text; v_fy text := public.fy_code(); v_last int;
begin
  if public.auth_tenant_id() is null then raise exception 'no company in session'; end if;
  if p_kind = 'CAN' then v_series := 'rks_can'; v_code := 'CAN';
  elsif p_kind = 'FREIGHT_CERT' then v_series := 'rks_fc'; v_code := 'FC';
  else raise exception 'Unknown document.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(last_value), 0) into v_last from public.document_sequences where tenant_id = public.auth_tenant_id() and series = v_series and fy_code = v_fy;
  return 'RKS/' || v_code || '/20' || substr(v_fy, 1, 2) || '-' || substr(v_fy, 3, 2) || '/' || lpad((v_last + 1)::text, 4, '0');
end $$;
revoke all on function public.ff_doc_number_preview(text) from public, anon;
grant execute on function public.ff_doc_number_preview(text) to authenticated;

-- Issue (first time) or revise (same number, next revision). The PDF is already built and stored by the caller; the number is taken
-- here, in the same transaction as the row, so a failure anywhere leaves no gap.
create or replace function public.issue_ff_document(p_ff uuid, p_kind text, p_expected text, p_revision integer, p_payload jsonb, p_path text, p_name text, p_size bigint) returns text
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_slot text; v_series text; v_code text; v_fy text := public.fy_code(); prev record;
        v_no text; v_rev int; v_ver int; v_me text; n int;
begin
  if public.auth_role() not in ('admin','documentation') then
    raise exception 'Only Documentation and Admin can issue a document.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_kind = 'CAN' then v_slot := 'CAN'; v_series := 'rks_can'; v_code := 'CAN';
    if s.booking_type is distinct from 'Import' then raise exception 'A Cargo Arrival Notice is issued on Import bookings only.' using errcode = 'restrict_violation'; end if;
    if coalesce(trim(p_payload ->> 'consignee_name'), '') = '' then raise exception 'Consignee is required.' using errcode = 'check_violation'; end if;
    if coalesce(trim(p_payload ->> 'eta_pod'), '') = '' then raise exception 'ETA at the port of discharge is required.' using errcode = 'check_violation'; end if;
    if coalesce(trim(p_payload ->> 'pod'), '') = '' then raise exception 'Port of discharge is required.' using errcode = 'check_violation'; end if;
    if jsonb_array_length(coalesce(p_payload -> 'containers', '[]'::jsonb)) = 0 then raise exception 'At least one container is required.' using errcode = 'check_violation'; end if;
  elsif p_kind = 'FREIGHT_CERT' then v_slot := 'FREIGHT_CERT'; v_series := 'rks_fc'; v_code := 'FC';
    if coalesce(trim(p_payload ->> 'bl_no'), '') = '' then raise exception 'Bill of lading number is required.' using errcode = 'check_violation'; end if;
    if jsonb_array_length(coalesce(p_payload -> 'containers', '[]'::jsonb)) = 0 then raise exception 'At least one container is required.' using errcode = 'check_violation'; end if;
    if jsonb_array_length(coalesce(p_payload -> 'freight', '[]'::jsonb)) = 0 then raise exception 'An ocean freight line is required.' using errcode = 'check_violation'; end if;
  else raise exception 'Unknown document.' using errcode = 'restrict_violation'; end if;
  if p_path not like public.auth_tenant_id()::text || '/' || p_ff::text || '/%' then raise exception 'That file path is not allowed.' using errcode = 'restrict_violation'; end if;

  select doc_number, revision into prev from public.ff_doc_files
   where ff_shipment_id = p_ff and slot = v_slot and kind = 'issued' and deleted_at is null order by revision desc limit 1;
  if found then
    v_no := prev.doc_number; v_rev := prev.revision + 1;
  else
    n := public.next_document_number(v_series, v_fy);
    v_no := 'RKS/' || v_code || '/20' || substr(v_fy, 1, 2) || '-' || substr(v_fy, 3, 2) || '/' || lpad(n::text, 4, '0');
    v_rev := 0;
  end if;
  -- the PDF printed this number and revision; if they moved meanwhile the whole call (and any number taken) is rolled back
  if v_no is distinct from p_expected or v_rev is distinct from p_revision then
    raise exception 'The number or revision moved on (now % rev %). Preview again and issue.', v_no, v_rev using errcode = 'restrict_violation';
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = v_slot;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, file_name, content_type, size_bytes, storage_path, doc_number, revision, locked, payload, uploaded_by, uploaded_by_name)
  values (s.tenant_id, p_ff, v_slot, v_ver, 'issued', p_name, 'application/pdf', p_size, p_path, v_no, v_rev, true, p_payload, auth.uid(), coalesce(v_me, 'Staff'));
  return v_no;
end $$;
revoke all on function public.issue_ff_document(uuid, text, text, integer, jsonb, text, text, bigint) from public, anon;
grant execute on function public.issue_ff_document(uuid, text, text, integer, jsonb, text, text, bigint) to authenticated;
