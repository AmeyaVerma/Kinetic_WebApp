-- 0196 RKS Spec v3, Phases 7 and 8 (Documents; Customers, agents and masters).
-- Every rule is enforced here; the screens only show what these functions allow.
--
-- PHASE 7
--  A. Document files: more slots (SI, MSDS, AWB, HBL draft, DO request, Job order), a status (Uploaded / Issued / Superseded),
--     "Visible to portal", "Approved", DOCX and XLSX uploads up to 15 MB, file names booking no. + type + version.
--  B. Drafts: one saved draft per booking and document (Save as draft), cleared when the document is issued.
--  C. Issuing: five documents on one numbering pattern; a re-issue marks the old version Superseded.
-- PHASE 8
--  D. Parties: duplicate check, merge proposals (an Admin picks), the merge itself (nothing deleted), no placeholder parties.
--  E. Agents: Active needs country and short code; agreement dates; agreed charges change only with a second Admin, history kept.
--  F. Masters: Banks, Payment terms, Incoterms (new or changed records go to approval, duplicate check first); vessel name/IMO check.
--  G. The 36 imported Inactive vendor records are cleared one at a time by an Admin, after reading the reviewer note.

------------------------------------------------------------ A. Document files
alter table public.ff_doc_files drop constraint if exists ff_doc_files_slot_check;
alter table public.ff_doc_files add constraint ff_doc_files_slot_check check (slot in
  ('MBL','HBL','VGM','CLP','SHIPPING_BILL','DO','CAN','FREIGHT_CERT','OFFLOADING_LETTER','CI_PL','SI','MSDS','AWB','HBL_DRAFT','DO_REQUEST','JOB_ORDER'));
alter table public.ff_doc_files
  add column if not exists status text,
  add column if not exists visible_to_portal boolean not null default false,
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by_name text;
update public.ff_doc_files set status = case when kind = 'upload' then 'Uploaded' else 'Issued' end where status is null;
update public.ff_doc_files f set status = 'Superseded'
 where f.kind = 'issued' and exists (select 1 from public.ff_doc_files g where g.ff_shipment_id = f.ff_shipment_id and g.slot = f.slot and g.kind = 'issued' and g.revision > f.revision);
alter table public.ff_doc_files alter column status set default 'Uploaded';
alter table public.ff_doc_files alter column status set not null;
alter table public.ff_doc_files drop constraint if exists ff_doc_files_status_check;
alter table public.ff_doc_files add constraint ff_doc_files_status_check check (status in ('Uploaded','Issued','Superseded'));

update storage.buckets set file_size_limit = 15728640,
  allowed_mime_types = array['application/pdf','image/jpeg','image/png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
 where id = 'ff-doc-files';

create or replace function public.add_ff_doc_file(p_ff uuid, p_slot text, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_ver int; v_me text; v_ext text; v_name text;
begin
  if public.auth_role() not in ('admin','ops','documentation') then
    raise exception 'Only Operations, Documentation and Admin can upload documents.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_slot = 'CAN' and s.booking_type is distinct from 'Import' then raise exception 'A Cargo Arrival Notice belongs to an Import booking.' using errcode = 'restrict_violation'; end if;
  if p_path not like public.auth_tenant_id()::text || '/' || p_ff::text || '/%' then raise exception 'That file path is not allowed.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_size, 0) > 15728640 then raise exception 'A file can be at most 15 MB.' using errcode = 'check_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf','image/jpeg','image/png',
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') then
    raise exception 'Only PDF, JPG, PNG, DOCX or XLSX files can be uploaded.' using errcode = 'check_violation';
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = p_slot;
  select name into v_me from public.profiles where id = auth.uid();
  v_ext := lower(substring(coalesce(p_name, '') from '\.([A-Za-z0-9]{1,5})$'));
  v_name := regexp_replace(s.ref, '[^A-Za-z0-9]+', '-', 'g') || '_' || p_slot || '_v' || v_ver || case when v_ext is not null then '.' || v_ext else '' end;
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name)
  values (s.tenant_id, p_ff, p_slot, v_ver, 'upload', 'Uploaded', v_name, p_type, p_size, p_path, auth.uid(), coalesce(v_me, 'Staff'));
  -- an MSDS in its slot satisfies the hazardous-cargo gate on the lifecycle steps
  if p_slot = 'MSDS' then
    begin
      update public.ff_shipments set msds_path = p_path where id = p_ff;
    exception when others then null;
    end;
  end if;
  return v_ver;
end $$;
revoke all on function public.add_ff_doc_file(uuid, text, text, text, bigint, text) from public, anon;
grant execute on function public.add_ff_doc_file(uuid, text, text, text, bigint, text) to authenticated;

-- Visible to portal: an internal document (Job order) never is; a Superseded version is not either
create or replace function public.set_ff_doc_portal(p_id uuid, p_visible boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare f public.ff_doc_files%rowtype;
begin
  if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can change what the portal shows.' using errcode = 'insufficient_privilege'; end if;
  select * into f from public.ff_doc_files where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if p_visible and f.slot = 'JOB_ORDER' then raise exception 'A Job order is internal and is never shown on the portal.' using errcode = 'restrict_violation'; end if;
  if p_visible and f.status = 'Superseded' then raise exception 'A superseded version cannot be shown on the portal.' using errcode = 'restrict_violation'; end if;
  update public.ff_doc_files set visible_to_portal = p_visible where id = p_id;
end $$;
revoke all on function public.set_ff_doc_portal(uuid, boolean) from public, anon;
grant execute on function public.set_ff_doc_portal(uuid, boolean) to authenticated;

-- Approved: Documentation or Admin marks an uploaded document as checked
create or replace function public.approve_ff_doc_file(p_id uuid, p_approved boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare f public.ff_doc_files%rowtype; v_me text;
begin
  if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can approve a document.' using errcode = 'insufficient_privilege'; end if;
  select * into f from public.ff_doc_files where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if f.status = 'Superseded' then raise exception 'A superseded version cannot be approved.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_doc_files set approved_at = case when p_approved then now() end, approved_by_name = case when p_approved then coalesce(v_me, 'Staff') end where id = p_id;
end $$;
revoke all on function public.approve_ff_doc_file(uuid, boolean) from public, anon;
grant execute on function public.approve_ff_doc_file(uuid, boolean) to authenticated;

------------------------------------------------------------ B. Drafts
create table if not exists public.ff_doc_drafts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  slot text not null check (slot in ('CAN','FREIGHT_CERT','DO_REQUEST','JOB_ORDER','HBL_DRAFT')),
  payload jsonb not null,
  saved_by uuid,
  saved_by_name text,
  saved_at timestamptz not null default now(),
  unique (ff_shipment_id, slot)
);
alter table public.ff_doc_drafts enable row level security;
drop policy if exists "read ff doc drafts" on public.ff_doc_drafts;
create policy "read ff doc drafts" on public.ff_doc_drafts for select
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','documentation','ops'));
drop policy if exists "rks tab documents drafts" on public.ff_doc_drafts;
create policy "rks tab documents drafts" on public.ff_doc_drafts as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('documents')));
drop trigger if exists ff_doc_drafts_audit on public.ff_doc_drafts;
create trigger ff_doc_drafts_audit after insert or update or delete on public.ff_doc_drafts for each row execute function public.audit_row_change();

create or replace function public.save_ff_doc_draft(p_ff uuid, p_kind text, p_payload jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_me text;
begin
  if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can save a document draft.' using errcode = 'insufficient_privilege'; end if;
  if p_kind not in ('CAN','FREIGHT_CERT','DO_REQUEST','JOB_ORDER','HBL_DRAFT') then raise exception 'Unknown document.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_doc_drafts (tenant_id, ff_shipment_id, slot, payload, saved_by, saved_by_name)
  values (s.tenant_id, p_ff, p_kind, p_payload, auth.uid(), coalesce(v_me, 'Staff'))
  on conflict (ff_shipment_id, slot) do update set payload = excluded.payload, saved_by = excluded.saved_by, saved_by_name = excluded.saved_by_name, saved_at = now();
end $$;
revoke all on function public.save_ff_doc_draft(uuid, text, jsonb) from public, anon;
grant execute on function public.save_ff_doc_draft(uuid, text, jsonb) to authenticated;

create or replace function public.discard_ff_doc_draft(p_ff uuid, p_kind text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can discard a document draft.' using errcode = 'insufficient_privilege'; end if;
  delete from public.ff_doc_drafts where ff_shipment_id = p_ff and slot = p_kind and tenant_id = public.auth_tenant_id();
end $$;
revoke all on function public.discard_ff_doc_draft(uuid, text) from public, anon;
grant execute on function public.discard_ff_doc_draft(uuid, text) to authenticated;

------------------------------------------------------------ C. Numbers and issue for five documents
create or replace function public.ff_doc_number_preview(p_kind text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare v_series text; v_code text; v_fy text := public.fy_code(); v_last int;
begin
  if public.auth_tenant_id() is null then raise exception 'no company in session'; end if;
  v_series := case p_kind when 'CAN' then 'rks_can' when 'FREIGHT_CERT' then 'rks_fc' when 'DO_REQUEST' then 'rks_dor' when 'JOB_ORDER' then 'rks_jo' when 'HBL_DRAFT' then 'rks_hbld' end;
  v_code := case p_kind when 'CAN' then 'CAN' when 'FREIGHT_CERT' then 'FC' when 'DO_REQUEST' then 'DOR' when 'JOB_ORDER' then 'JO' when 'HBL_DRAFT' then 'HBLD' end;
  if v_series is null then raise exception 'Unknown document.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(last_value), 0) into v_last from public.document_sequences where tenant_id = public.auth_tenant_id() and series = v_series and fy_code = v_fy;
  return 'RKS/' || v_code || '/20' || substr(v_fy, 1, 2) || '-' || substr(v_fy, 3, 2) || '/' || lpad((v_last + 1)::text, 4, '0');
end $$;
revoke all on function public.ff_doc_number_preview(text) from public, anon;
grant execute on function public.ff_doc_number_preview(text) to authenticated;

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
  v_slot := p_kind;
  v_series := case p_kind when 'CAN' then 'rks_can' when 'FREIGHT_CERT' then 'rks_fc' when 'DO_REQUEST' then 'rks_dor' when 'JOB_ORDER' then 'rks_jo' when 'HBL_DRAFT' then 'rks_hbld' end;
  v_code := case p_kind when 'CAN' then 'CAN' when 'FREIGHT_CERT' then 'FC' when 'DO_REQUEST' then 'DOR' when 'JOB_ORDER' then 'JO' when 'HBL_DRAFT' then 'HBLD' end;
  if v_series is null then raise exception 'Unknown document.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'CAN' then
    if s.booking_type is distinct from 'Import' then raise exception 'A Cargo Arrival Notice is issued on Import bookings only.' using errcode = 'restrict_violation'; end if;
    if coalesce(trim(p_payload ->> 'consignee_name'), '') = '' then raise exception 'Consignee is required.' using errcode = 'check_violation'; end if;
    if coalesce(trim(p_payload ->> 'eta_pod'), '') = '' then raise exception 'ETA at the port of discharge is required.' using errcode = 'check_violation'; end if;
    if coalesce(trim(p_payload ->> 'pod'), '') = '' then raise exception 'Port of discharge is required.' using errcode = 'check_violation'; end if;
    if jsonb_array_length(coalesce(p_payload -> 'containers', '[]'::jsonb)) = 0 then raise exception 'At least one container is required.' using errcode = 'check_violation'; end if;
  elsif p_kind = 'FREIGHT_CERT' then
    if coalesce(trim(p_payload ->> 'bl_no'), '') = '' then raise exception 'Bill of lading number is required.' using errcode = 'check_violation'; end if;
    if jsonb_array_length(coalesce(p_payload -> 'containers', '[]'::jsonb)) = 0 then raise exception 'At least one container is required.' using errcode = 'check_violation'; end if;
    if jsonb_array_length(coalesce(p_payload -> 'freight', '[]'::jsonb)) = 0 then raise exception 'An ocean freight line is required.' using errcode = 'check_violation'; end if;
  else
    if p_kind = 'DO_REQUEST' and s.booking_type is distinct from 'Import' then raise exception 'A Delivery Order request belongs to an Import booking.' using errcode = 'restrict_violation'; end if;
    if jsonb_typeof(p_payload -> 'fields') is distinct from 'array' or jsonb_array_length(p_payload -> 'fields') = 0 then raise exception 'The document has no details to issue.' using errcode = 'check_violation'; end if;
  end if;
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
  if v_no is distinct from p_expected or v_rev is distinct from p_revision then
    raise exception 'The number or revision moved on (now % rev %). Preview again and issue.', v_no, v_rev using errcode = 'restrict_violation';
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = v_slot;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_doc_files set status = 'Superseded', visible_to_portal = false
   where ff_shipment_id = p_ff and slot = v_slot and kind = 'issued' and status = 'Issued';
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, doc_number, revision, locked, payload, uploaded_by, uploaded_by_name)
  values (s.tenant_id, p_ff, v_slot, v_ver, 'issued', 'Issued', p_name, 'application/pdf', p_size, p_path, v_no, v_rev, true, p_payload, auth.uid(), coalesce(v_me, 'Staff'));
  delete from public.ff_doc_drafts where ff_shipment_id = p_ff and slot = v_slot;
  return v_no;
end $$;
revoke all on function public.issue_ff_document(uuid, text, text, integer, jsonb, text, text, bigint) from public, anon;
grant execute on function public.issue_ff_document(uuid, text, text, integer, jsonb, text, text, bigint) to authenticated;

------------------------------------------------------------ D. Parties: duplicates, merge, no placeholders
alter table public.parties add column if not exists source_party_id uuid;

create or replace function public.party_norm(t text) returns text language sql immutable as $$
  select trim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(t, '')),
    '\m(private|pvt|limited|ltd|llp|inc|co|company|corp|corporation|the|and)\M', ' ', 'g'), '[^a-z0-9]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function public.party_duplicates(p_name text, p_gstin text, p_exclude uuid default null)
returns table (id uuid, legal_name text, gstin text, reason text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_n text := public.party_norm(p_name); v_g text := upper(trim(coalesce(p_gstin, '')));
begin
  if public.auth_tenant_id() is null or public.auth_role() in ('customer', 'agent') then return; end if;
  if v_n = '' and v_g = '' then return; end if;
  return query
    select p.id, coalesce(p.legal_name, p.display_name), p.gstin,
           case when v_g <> '' and upper(trim(coalesce(p.gstin, ''))) = v_g then 'Same GSTIN'
                when public.party_norm(coalesce(p.legal_name, p.display_name)) = v_n then 'Same name'
                else 'Similar name' end
      from public.parties p
     where p.tenant_id = public.auth_tenant_id() and p.merged_into is null and (p_exclude is null or p.id <> p_exclude)
       and ((v_g <> '' and upper(trim(coalesce(p.gstin, ''))) = v_g)
         or (v_n <> '' and public.party_norm(coalesce(p.legal_name, p.display_name)) = v_n)
         or (length(v_n) >= 5 and length(public.party_norm(coalesce(p.legal_name, p.display_name))) >= 5
             and (public.party_norm(coalesce(p.legal_name, p.display_name)) like v_n || '%' or v_n like public.party_norm(coalesce(p.legal_name, p.display_name)) || '%')))
     order by 4, 2 limit 8;
end $$;
revoke all on function public.party_duplicates(text, text, uuid) from public, anon;
grant execute on function public.party_duplicates(text, text, uuid) to authenticated;

-- Pairs the Admin may want to merge. It only proposes; nothing changes until merge_parties is called for a pair.
create or replace function public.party_merge_proposals()
returns table (a_id uuid, a_name text, a_test boolean, b_id uuid, b_name text, b_test boolean, reason text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can look for duplicate parties.' using errcode = 'insufficient_privilege'; end if;
  return query
    select a.id, coalesce(a.legal_name, a.display_name), a.is_test, b.id, coalesce(b.legal_name, b.display_name), b.is_test,
           case when coalesce(trim(a.gstin), '') <> '' and upper(trim(a.gstin)) = upper(trim(b.gstin)) then 'Same GSTIN'
                when coalesce(trim(a.pan), '') <> '' and upper(trim(a.pan)) = upper(trim(b.pan)) then 'Same PAN'
                when public.party_norm(coalesce(a.legal_name, a.display_name)) = public.party_norm(coalesce(b.legal_name, b.display_name)) then 'Same name'
                else 'Similar name' end
      from public.parties a join public.parties b on b.tenant_id = a.tenant_id and b.id > a.id
     where a.tenant_id = public.auth_tenant_id() and a.merged_into is null and b.merged_into is null
       and a.party_type <> 'Control' and b.party_type <> 'Control'
       and ((coalesce(trim(a.gstin), '') <> '' and upper(trim(a.gstin)) = upper(trim(b.gstin)))
         or (coalesce(trim(a.pan), '') <> '' and upper(trim(a.pan)) = upper(trim(b.pan)))
         or (public.party_norm(coalesce(a.legal_name, a.display_name)) <> '' and public.party_norm(coalesce(a.legal_name, a.display_name)) = public.party_norm(coalesce(b.legal_name, b.display_name)))
         or (length(public.party_norm(coalesce(a.legal_name, a.display_name))) >= 6 and length(public.party_norm(coalesce(b.legal_name, b.display_name))) >= 6
             and (public.party_norm(coalesce(b.legal_name, b.display_name)) like public.party_norm(coalesce(a.legal_name, a.display_name)) || '%'
               or public.party_norm(coalesce(a.legal_name, a.display_name)) like public.party_norm(coalesce(b.legal_name, b.display_name)) || '%')))
     order by 7, 2 limit 200;
end $$;
revoke all on function public.party_merge_proposals() from public, anon;
grant execute on function public.party_merge_proposals() to authenticated;

-- Merge: everything that pointed at the dropped party now points at the kept one; the dropped record stays, Inactive, marked merged. Nothing is deleted.
create or replace function public.merge_parties(p_keep uuid, p_drop uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare k public.parties%rowtype; d public.parties%rowtype; r record; v_moved int := 0; n int;
begin
  if not public.is_admin() then raise exception 'Only an Admin can merge parties.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for the merge.' using errcode = 'restrict_violation'; end if;
  if p_keep = p_drop then raise exception 'Choose two different parties.' using errcode = 'restrict_violation'; end if;
  select * into k from public.parties where id = p_keep and tenant_id = public.auth_tenant_id() and merged_into is null;
  select * into d from public.parties where id = p_drop and tenant_id = public.auth_tenant_id() and merged_into is null;
  if k.id is null or d.id is null then raise exception 'Both parties must exist and not be merged already.' using errcode = 'no_data_found'; end if;
  if k.is_test is distinct from d.is_test then raise exception 'A test party cannot be merged with a real one.' using errcode = 'restrict_violation'; end if;
  for r in
    select c.conrelid::regclass::text as tbl, a.attname::text as col
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.confrelid = 'public.parties'::regclass and c.contype = 'f' and array_length(c.conkey, 1) = 1
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_keep, p_drop;
      get diagnostics n = row_count;
      v_moved := v_moved + n;
    exception
      when unique_violation then
        raise exception 'Cannot merge: both parties already have a record in % (only one is allowed). Resolve that first.', r.tbl using errcode = 'restrict_violation';
      when insufficient_privilege or restrict_violation or check_violation or raise_exception then
        raise exception 'Cannot merge: records in % cannot be moved (%).', r.tbl, sqlerrm using errcode = 'restrict_violation';
    end;
  end loop;
  update public.parties set merged_into = p_keep, status = 'Inactive', remarks = left(coalesce(remarks || E'\n', '') || 'Merged into ' || coalesce(k.legal_name, k.display_name) || ': ' || trim(p_reason), 2000) where id = p_drop;
  update public.parties set aliases = array_append(coalesce(aliases, '{}'::text[]), coalesce(d.legal_name, d.display_name)) where id = p_keep;
end $$;
revoke all on function public.merge_parties(uuid, uuid, text) from public, anon;
grant execute on function public.merge_parties(uuid, uuid, text) to authenticated;

-- RKS has no placeholder parties: "SAME AS CONSIGNEE" and "TO ORDER" are a text option on the booking
create or replace function public.guard_party_placeholder() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.is_rks_tenant(new.tenant_id)
     and upper(trim(coalesce(new.legal_name, new.display_name, ''))) in ('TO ORDER', 'TO THE ORDER', 'SAME AS CONSIGNEE', 'SAME AS NOTIFY', 'SAME AS SHIPPER') then
    raise exception '"%" is not a party. Use it as the text option on the booking.', coalesce(new.legal_name, new.display_name) using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_party_placeholder on public.parties;
create trigger aa_guard_party_placeholder before insert or update of legal_name, display_name on public.parties for each row execute function public.guard_party_placeholder();

------------------------------------------------------------ E. Agents
-- Active needs a country and a short code (RKS). Applies to a new Active agent and to one becoming Active (a Needs-review flag cleared).
create or replace function public.guard_agent_active() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_was boolean; v_is boolean;
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  v_is := new.status = 'Active' and coalesce(new.review_status, '') <> 'Needs review';
  v_was := tg_op = 'UPDATE' and old.status = 'Active' and coalesce(old.review_status, '') <> 'Needs review';
  if v_is and not v_was and (coalesce(trim(new.country), '') = '' or coalesce(trim(new.code), '') = '') then
    raise exception 'An agent needs a country and a short code before it can be Active.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists ab_guard_agent_active on public.agents;
create trigger ab_guard_agent_active before insert or update on public.agents for each row execute function public.guard_agent_active();

alter table public.agent_doc_files add column if not exists valid_from date, add column if not exists valid_to date;
create or replace function public.set_agent_agreement_dates(p_id uuid, p_from date, p_to date) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() not in ('admin', 'documentation') then raise exception 'Only Documentation and Admin can set the agreement dates.' using errcode = 'insufficient_privilege'; end if;
  if p_from is null then raise exception 'Valid from is required.' using errcode = 'check_violation'; end if;
  if p_to is not null and p_to < p_from then raise exception 'Valid to cannot be before valid from.' using errcode = 'check_violation'; end if;
  update public.agent_doc_files set valid_from = p_from, valid_to = p_to
   where id = p_id and tenant_id = public.auth_tenant_id() and slot = 'AGREEMENT' and deleted_at is null;
  if not found then raise exception 'That agreement file does not exist.' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.set_agent_agreement_dates(uuid, date, date) from public, anon;
grant execute on function public.set_agent_agreement_dates(uuid, date, date) to authenticated;

create table if not exists public.agent_agreed_charges (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete restrict,
  section text not null default 'General',
  charge text not null,
  size text not null default 'Any',
  direction text not null default 'Both',
  unit text not null default 'Per container',
  currency text not null default 'USD',
  rate numeric(14,2) not null check (rate >= 0),
  valid_from date not null,
  valid_to date,
  clause text,
  created_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from),
  check (direction in ('Import','Export','Both')),
  check (size in ('Any','20','40','LCL'))
);
create index if not exists agent_agreed_charges_agent_idx on public.agent_agreed_charges (agent_id);
create table if not exists public.agent_charge_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null,
  charge_id uuid,
  op text not null,
  old_row jsonb,
  new_row jsonb,
  reason text,
  requested_by text,
  approved_by text,
  decided_at timestamptz not null default now()
);
create index if not exists agent_charge_history_agent_idx on public.agent_charge_history (agent_id);
alter table public.agent_agreed_charges enable row level security;
alter table public.agent_charge_history enable row level security;
drop policy if exists "read agreed charges" on public.agent_agreed_charges;
create policy "read agreed charges" on public.agent_agreed_charges for select
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin', 'finance', 'documentation', 'management'));
drop policy if exists "rks tab agreed charges" on public.agent_agreed_charges;
create policy "rks tab agreed charges" on public.agent_agreed_charges as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('rks_agents')));
drop policy if exists "read charge history" on public.agent_charge_history;
create policy "read charge history" on public.agent_charge_history for select
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin', 'finance', 'documentation', 'management'));
drop policy if exists "rks tab charge history" on public.agent_charge_history;
create policy "rks tab charge history" on public.agent_charge_history as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('rks_agents')));
drop trigger if exists agent_agreed_charges_audit on public.agent_agreed_charges;
create trigger agent_agreed_charges_audit after insert or update or delete on public.agent_agreed_charges for each row execute function public.audit_row_change();
drop trigger if exists agent_charge_history_audit on public.agent_charge_history;
create trigger agent_charge_history_audit after insert on public.agent_charge_history for each row execute function public.audit_row_change();
-- no insert/update/delete rule on purpose: charges change only through the two functions below

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type in (
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit',
  'party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change',
  'mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete','invoice_note','agent_charges'));

-- An Admin asks for a change to an agent's agreed charges (add, change or remove one line); a second Admin decides.
create or replace function public.request_agent_charge_change(p_agent uuid, p_op text, p_charge uuid, p_row jsonb, p_reason text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare a public.agents%rowtype; v_me text; v_id uuid; v_old jsonb; v_label text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can ask to change agreed charges.' using errcode = 'insufficient_privilege'; end if;
  if p_op not in ('INSERT', 'UPDATE', 'DELETE') then raise exception 'Unknown change.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for the change.' using errcode = 'restrict_violation'; end if;
  select * into a from public.agents where id = p_agent and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if p_op <> 'DELETE' then
    if coalesce(trim(p_row ->> 'charge'), '') = '' then raise exception 'The charge name is required.' using errcode = 'check_violation'; end if;
    if coalesce((p_row ->> 'rate')::numeric, -1) < 0 then raise exception 'The rate is required and cannot be negative.' using errcode = 'check_violation'; end if;
    if coalesce(p_row ->> 'valid_from', '') = '' then raise exception 'Valid from is required.' using errcode = 'check_violation'; end if;
    if coalesce(p_row ->> 'valid_to', '') <> '' and (p_row ->> 'valid_to')::date < (p_row ->> 'valid_from')::date then raise exception 'Valid to cannot be before valid from.' using errcode = 'check_violation'; end if;
    if coalesce(p_row ->> 'currency', '') !~ '^[A-Z]{3}$' then raise exception 'The currency is a 3-letter code, for example USD.' using errcode = 'check_violation'; end if;
  end if;
  if p_op <> 'INSERT' then
    select to_jsonb(c) into v_old from public.agent_agreed_charges c where c.id = p_charge and c.agent_id = p_agent;
    if v_old is null then raise exception 'That charge line does not exist.' using errcode = 'no_data_found'; end if;
  end if;
  if exists (select 1 from public.approvals where entity_type = 'agent_charges' and entity_id = p_agent::text and status = 'Pending') then
    raise exception 'A change to this agent''s charges is already waiting for a second Admin.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_label := coalesce(p_row ->> 'charge', v_old ->> 'charge');
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (a.tenant_id, 'agent_charges', p_agent::text, a.name,
          'Agreed charges, ' || a.name || ': ' || case p_op when 'INSERT' then 'add ' when 'UPDATE' then 'change ' else 'remove ' end || coalesce(v_label, 'a line'),
          coalesce(v_me, 'Admin'), auth.uid(), 'Pending',
          jsonb_build_object('agentChargeChange', true, 'agent_id', p_agent, 'op', p_op, 'charge_id', p_charge, 'row', p_row, 'old', v_old, 'reason', trim(p_reason)))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.request_agent_charge_change(uuid, text, uuid, jsonb, text) from public, anon;
grant execute on function public.request_agent_charge_change(uuid, text, uuid, jsonb, text) to authenticated;

create or replace function public.decide_agent_charge_change(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text; pl jsonb; v_agent uuid; v_op text; v_row jsonb; v_cid uuid;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'agent_charges' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.is_admin() then raise exception 'Only a second Admin can decide a change to agreed charges.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if a.requested_by_user = auth.uid() or lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then
    raise exception 'You raised this change; a second Admin has to decide it.' using errcode = 'restrict_violation';
  end if;
  pl := a.payload; v_agent := (pl ->> 'agent_id')::uuid; v_op := pl ->> 'op'; v_row := pl -> 'row'; v_cid := nullif(pl ->> 'charge_id', '')::uuid;
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for rejecting.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = trim(p_reason) where id = a.id;
    return;
  end if;
  if v_op = 'INSERT' then
    insert into public.agent_agreed_charges (tenant_id, agent_id, section, charge, size, direction, unit, currency, rate, valid_from, valid_to, clause)
    values (a.tenant_id, v_agent, coalesce(nullif(v_row ->> 'section', ''), 'General'), v_row ->> 'charge', coalesce(nullif(v_row ->> 'size', ''), 'Any'),
            coalesce(nullif(v_row ->> 'direction', ''), 'Both'), coalesce(nullif(v_row ->> 'unit', ''), 'Per container'), v_row ->> 'currency',
            (v_row ->> 'rate')::numeric, (v_row ->> 'valid_from')::date, nullif(v_row ->> 'valid_to', '')::date, nullif(v_row ->> 'clause', ''))
    returning id into v_cid;
  elsif v_op = 'UPDATE' then
    update public.agent_agreed_charges set section = coalesce(nullif(v_row ->> 'section', ''), section), charge = v_row ->> 'charge',
           size = coalesce(nullif(v_row ->> 'size', ''), size), direction = coalesce(nullif(v_row ->> 'direction', ''), direction),
           unit = coalesce(nullif(v_row ->> 'unit', ''), unit), currency = v_row ->> 'currency', rate = (v_row ->> 'rate')::numeric,
           valid_from = (v_row ->> 'valid_from')::date, valid_to = nullif(v_row ->> 'valid_to', '')::date, clause = nullif(v_row ->> 'clause', '')
     where id = v_cid and agent_id = v_agent;
  else
    delete from public.agent_agreed_charges where id = v_cid and agent_id = v_agent;
  end if;
  insert into public.agent_charge_history (tenant_id, agent_id, charge_id, op, old_row, new_row, reason, requested_by, approved_by)
  values (a.tenant_id, v_agent, v_cid, v_op, pl -> 'old', v_row, pl ->> 'reason', a.requested_by, coalesce(v_me, 'Admin'));
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;
revoke all on function public.decide_agent_charge_change(uuid, boolean, text) from public, anon;
grant execute on function public.decide_agent_charge_change(uuid, boolean, text) to authenticated;

------------------------------------------------------------ F. Masters: Banks, Payment terms, Incoterms; vessel check
create table if not exists public.master_banks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  name text not null,
  account_name text,
  account_no text,
  ifsc text,
  swift text,
  branch text,
  currency text not null default 'INR',
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.master_payment_terms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  name text not null,
  days integer not null default 0 check (days >= 0),
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.master_incoterms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  code text not null,
  name text not null,
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists master_banks_name_uq on public.master_banks (tenant_id, lower(name), lower(coalesce(account_no, '')));
create unique index if not exists master_payment_terms_name_uq on public.master_payment_terms (tenant_id, lower(name));
create unique index if not exists master_incoterms_code_uq on public.master_incoterms (tenant_id, upper(code));

insert into public.master_incoterms (tenant_id, code, name)
select t.id, v.code, v.name from public.tenants t cross join (values
  ('EXW','Ex Works'),('FCA','Free Carrier'),('FAS','Free Alongside Ship'),('FOB','Free On Board'),('CFR','Cost and Freight'),
  ('CIF','Cost, Insurance and Freight'),('CPT','Carriage Paid To'),('CIP','Carriage and Insurance Paid To'),('DAP','Delivered At Place'),
  ('DPU','Delivered At Place Unloaded'),('DDP','Delivered Duty Paid')) v(code, name)
where t.name ilike 'rks%' on conflict do nothing;
insert into public.master_payment_terms (tenant_id, name, days)
select t.id, v.name, v.days from public.tenants t cross join (values
  ('Advance',0),('Against delivery',0),('Net 7',7),('Net 15',15),('Net 30',30),('Net 45',45)) v(name, days)
where t.name ilike 'rks%' on conflict do nothing;
insert into public.master_banks (tenant_id, name, account_name, account_no, ifsc, currency, is_default)
select cs.tenant_id, coalesce(nullif(cs.bank_name, ''), 'Company bank'), cs.legal_name, cs.bank_account, cs.bank_ifsc, 'INR', true
  from public.company_settings cs join public.tenants t on t.id = cs.tenant_id
 where t.name ilike 'rks%' and coalesce(cs.bank_account, '') <> '' on conflict do nothing;

do $$ declare t text; begin
  foreach t in array array['master_banks','master_payment_terms','master_incoterms'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select using (tenant_id = public.auth_tenant_id() and public.auth_role() in (''admin'',''ops'',''finance'',''sales'',''documentation'',''management''))', t);
    execute format('drop policy if exists "write %1$s" on public.%1$I', t);
    execute format('create policy "write %1$s" on public.%1$I for all using (tenant_id = public.auth_tenant_id() and public.auth_role() in (''admin'',''ops'',''finance'',''sales'',''documentation'')) with check (tenant_id = public.auth_tenant_id() and public.auth_role() in (''admin'',''ops'',''finance'',''sales'',''documentation''))', t);
    execute format('drop trigger if exists %1$I on public.%2$I', t || '_audit', t);
    execute format('create trigger %1$I after insert or update or delete on public.%2$I for each row execute function public.audit_row_change()', t || '_audit', t);
    execute format('drop trigger if exists aa_route_master_change on public.%I', t);
    execute format('create trigger aa_route_master_change before insert or update or delete on public.%I for each row execute function public.route_master_change()', t);
  end loop;
end $$;

-- The duplicate check comes first (it sorts before aa_route_master_change), so a request that repeats a record is refused at once
create or replace function public.guard_master_duplicate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_dup boolean := false;
begin
  if tg_op = 'DELETE' then return old; end if;
  if tg_table_name = 'master_banks' then
    select exists (select 1 from public.master_banks x where x.tenant_id = new.tenant_id and x.id <> new.id and lower(x.name) = lower(new.name) and lower(coalesce(x.account_no, '')) = lower(coalesce(new.account_no, ''))) into v_dup;
  elsif tg_table_name = 'master_payment_terms' then
    select exists (select 1 from public.master_payment_terms x where x.tenant_id = new.tenant_id and x.id <> new.id and lower(x.name) = lower(new.name)) into v_dup;
  elsif tg_table_name = 'master_incoterms' then
    select exists (select 1 from public.master_incoterms x where x.tenant_id = new.tenant_id and x.id <> new.id and upper(x.code) = upper(new.code)) into v_dup;
  elsif tg_table_name = 'vessels' then
    if tg_op = 'UPDATE' and new.name is not distinct from old.name and new.imo_code is not distinct from old.imo_code then return new; end if;
    select exists (select 1 from public.vessels x where x.tenant_id = new.tenant_id and x.id <> new.id
       and ((coalesce(trim(new.imo_code), '') <> '' and trim(x.imo_code) = trim(new.imo_code)) or lower(trim(x.name)) = lower(trim(new.name)))) into v_dup;
  end if;
  if v_dup then raise exception 'That already exists in this master. Open the existing record instead.' using errcode = 'unique_violation'; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['master_banks','master_payment_terms','master_incoterms','vessels'] loop
    execute format('drop trigger if exists aa_dup_master on public.%I', t);
    execute format('create trigger aa_dup_master before insert or update on public.%I for each row execute function public.guard_master_duplicate()', t);
  end loop;
end $$;

-- the Master-tab refusal for RKS now also covers the three new masters
create or replace function public.route_master_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_me text; v_label text;
begin
  if current_setting('app.master_change_apply', true) = '1' or auth.uid() is null or public.is_admin() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_table_name in ('sea_ports','air_ports','icds','sea_port_terminals','vessels','vessel_voyages','lines','vendors','package_types','container_types','units_of_measurement','currencies',
                       'master_banks','master_payment_terms','master_incoterms')
     and public.is_rks_tenant(coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id()))
     and not public.has_tab('master') then
    raise exception 'new row violates row-level security policy for table "%"', tg_table_name using errcode = '42501';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_label := coalesce(v_row ->> 'name', v_row ->> 'legal_name', v_row ->> 'label', v_row ->> 'doc_type', v_row ->> 'code', v_row ->> 'id');
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id()), 'master_change', coalesce(v_row ->> 'id', ''), v_label,
          initcap(lower(tg_op)) || ' ' || replace(tg_table_name, '_', ' ') || ': ' || coalesce(v_label, ''),
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('table', tg_table_name, 'op', tg_op, 'old', v_old, 'new', v_new));
  if tg_op = 'UPDATE' then return old; end if;
  return null;
end $function$;

create or replace function public.apply_master_change(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  a public.approvals%rowtype; v_me text; v_tbl text; v_op text; v_new jsonb; v_cols text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_change';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then
    raise exception 'That request does not exist.' using errcode = 'no_data_found';
  end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can approve this.' using errcode = 'insufficient_privilege';
  end if;
  if lower(coalesce(v_me, '')) = lower(a.requested_by) then
    raise exception 'You raised this request; somebody else has to approve it.' using errcode = 'restrict_violation';
  end if;
  v_tbl := a.payload ->> 'table'; v_op := a.payload ->> 'op'; v_new := a.payload -> 'new';
  if v_tbl not in ('empty_depots','cfs','surveyors','chas','vendors',
                   'cfs_branches','cfs_contacts','cfs_documents','empty_depot_branches','empty_depot_contacts','empty_depot_documents',
                   'surveyor_branches','surveyor_contacts','surveyor_documents',
                   'sea_ports','air_ports','icds','vessels','agents','lines','package_types','container_types','currencies','lifecycle_steps','invoice_items',
                   'master_banks','master_payment_terms','master_incoterms') then
    raise exception 'Unknown record type.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.master_change_apply', '1', true);
  if v_op = 'INSERT' then
    execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', v_tbl, v_tbl) using v_new;
  elsif v_op = 'UPDATE' then
    select string_agg(format('%I = r.%I', column_name, column_name), ', ') into v_cols
      from information_schema.columns
     where table_schema = 'public' and table_name = v_tbl and column_name not in ('id', 'tenant_id', 'created_at');
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = ($2)::uuid', v_tbl, v_cols, v_tbl) using v_new, a.entity_id;
  elsif v_op = 'DELETE' then
    execute format('delete from public.%I where id = ($1)::uuid', v_tbl) using a.entity_id;
  end if;
  perform set_config('app.master_change_apply', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;

------------------------------------------------------------ G. Clearing the imported Inactive vendor records, one at a time
create or replace function public.clear_vendor_review(p_table text, p_id uuid, p_read boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_note text; v_status text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can clear a record.' using errcode = 'insufficient_privilege'; end if;
  if p_read is not true then raise exception 'Tick that you have read the reviewer note first.' using errcode = 'restrict_violation'; end if;
  if p_table not in ('cfs', 'empty_depots', 'surveyors') then raise exception 'Unknown record type.' using errcode = 'restrict_violation'; end if;
  execute format('select review_note, review_status from public.%I where id = $1 and tenant_id = public.auth_tenant_id()', p_table) into v_note, v_status using p_id;
  if v_status is null then raise exception 'That record does not exist.' using errcode = 'no_data_found'; end if;
  if v_status <> 'Needs review' then raise exception 'That record is not waiting for review.' using errcode = 'restrict_violation'; end if;
  if p_table = 'surveyors' then
    update public.surveyors set review_status = 'Ready', active = true where id = p_id;
  else
    execute format('update public.%I set review_status = ''Ready'', status = ''Active'' where id = $1', p_table) using p_id;
  end if;
end $$;
revoke all on function public.clear_vendor_review(text, uuid, boolean) from public, anon;
grant execute on function public.clear_vendor_review(text, uuid, boolean) to authenticated;

------------------------------------------------------------ H. The export log also records Word (docx) downloads
alter table public.export_log drop constraint if exists export_log_kind_check;
alter table public.export_log add constraint export_log_kind_check check (kind in ('csv', 'xlsx', 'pdf', 'docx'));
create or replace function public.log_export(p_kind text, p_what text, p_rows integer default null) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_dev text;
begin
  if auth.uid() is null or v_ten is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  if p_kind not in ('csv', 'xlsx', 'pdf', 'docx') then raise exception 'Unknown export kind.' using errcode = 'restrict_violation'; end if;
  begin v_dev := nullif(left(current_setting('request.headers', true)::json ->> 'user-agent', 300), ''); exception when others then v_dev := null; end;
  insert into public.export_log (tenant_id, user_id, user_name, kind, what, row_count, device)
  values (v_ten, auth.uid(), (select name from public.profiles where id = auth.uid()), p_kind, left(coalesce(p_what, ''), 200), p_rows, v_dev);
end $function$;
