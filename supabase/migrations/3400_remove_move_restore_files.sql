-- 3400 (F137, F106, F107). Removing a file: at RKS a reason is always needed, people remove their own uploads, anything else needs the Remove right, and the
-- line's, customer's, TDS and payment papers only Accounts (the right to record payments) or an Admin. Nothing is ever deleted: a removed file can be seen and
-- put back from the booking. A file in the wrong row is moved to the right one. The same file on a second booking is found by name and size.
-- Customers' KYC papers: no login can delete a row or a stored file any more, for any company; RKS and Kinetic staff take one off with a reason and it is kept.
insert into public._functions_before (migration, signature, body)
select 3400, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.delete_ff_doc_file(uuid, text)']) x on conflict do nothing;

create or replace function public._accounts_or_admin() returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce(public.auth_role() = 'admin' or public.can('acc.receipts.use'), false) $function$;
revoke all on function public._accounts_or_admin() from public, anon, authenticated;

-- the papers that belong to Accounts
create or replace function public._accounts_slot(p_slot text) returns boolean language sql immutable set search_path to 'public' as $function$
  select public.is_invoice_slot(p_slot) or p_slot = 'TDS_LETTER' $function$;

-- why this person may not take this file off its row; null = may. One rule for remove and move (RKS).
create or replace function public._doc_take_off_no(p_id uuid) returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare f public.ff_doc_files%rowtype;
begin
  select * into f from public.ff_doc_files where id = p_id;
  if public.auth_role() = 'admin' then return null; end if;
  if f.kind = 'upload' and f.uploaded_by = auth.uid() and public.is_staff() then return null; end if;
  if public._accounts_slot(f.slot) then
    return case when public._accounts_or_admin() then null else 'Only Accounts or an Admin can take this file off. You can remove only what you uploaded yourself.' end;
  end if;
  return case when public.can('rb.documents.remove.use') then null else 'You can remove only the files you uploaded yourself. Ask an Admin for this one.' end;
end $function$;
revoke all on function public._doc_take_off_no(uuid) from public, anon, authenticated;

do $x$
declare d text := pg_get_functiondef('public.delete_ff_doc_file(uuid, text)'::regprocedure); e text[];
begin
  foreach e slice 1 in array array[
    ['  if v_rks and v_kind = ''upload'' then',
     '  if public.is_rks_tenant(public.auth_tenant_id()) then -- 3400
    if length(trim(coalesce(p_reason, ''''))) < 3 then raise exception ''Write why this file is removed.'' using errcode = ''restrict_violation''; end if;
    if public._doc_take_off_no(p_id) is not null then raise exception ''%'', public._doc_take_off_no(p_id) using errcode = ''insufficient_privilege''; end if;
  elsif v_rks and v_kind = ''upload'' then'],
    ['  if public._own_step_file(p_id) then perform', '  if public.is_rks_tenant(public.auth_tenant_id()) or public._own_step_file(p_id) then perform']
  ] loop
    if length(d) - length(replace(d, e[1], '')) <> length(e[1]) then raise exception '3400: delete_ff_doc_file is not as expected near: %', left(e[1], 60); end if;
    d := replace(d, e[1], e[2]);
  end loop;
  d := replace(d, E'and deleted_at is null;\nend $function$', E'and deleted_at is null;\n  perform set_config(''app.key_change'', '''', true);\nend $function$');
  execute d;
end $x$;

-- the files taken off one booking
create or replace function public.removed_ff_doc_files(p_ff uuid)
returns table(id uuid, slot text, file_name text, storage_path text, uploaded_by_name text, uploaded_at timestamptz, removed_at timestamptz, removed_by text, reason text, can_restore boolean)
language sql stable security definer set search_path to 'public' as $function$
  select f.id, f.slot, coalesce(f.payload ->> 'original_name', substring(f.storage_path from '/\d{10,}-([^/]+)$'), f.file_name), f.storage_path, f.uploaded_by_name, f.uploaded_at,
         f.deleted_at, f.deleted_by_name, f.delete_reason,
         public.auth_role() = 'admin' or f.deleted_by = auth.uid() or case when public._accounts_slot(f.slot) then public._accounts_or_admin() else public.can('rb.documents.remove.use') end
    from public.ff_doc_files f
   where f.ff_shipment_id = p_ff and f.tenant_id = public.auth_tenant_id() and f.deleted_at is not null and f.prev_use_id is null
     and public.is_rks_tenant(f.tenant_id) and public.is_staff() and public.acc_gate('rb.documents.view', false)
   order by f.deleted_at desc limit 200 $function$;
revoke all on function public.removed_ff_doc_files(uuid) from public, anon;
grant execute on function public.removed_ff_doc_files(uuid) to authenticated;

create or replace function public.restore_ff_doc_file(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
declare f public.ff_doc_files%rowtype; v_key text := coalesce(current_setting('app.key_change', true), '');
begin
  select * into f from public.ff_doc_files where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null for update;
  if not found or not coalesce((select r.can_restore from public.removed_ff_doc_files(f.ff_shipment_id) r where r.id = p_id), false) then
    raise exception 'You cannot put this file back. Ask an Admin.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.key_change', '1', true);
  update public.ff_doc_files set deleted_at = null, deleted_by = null, deleted_by_name = null, delete_reason = null, visible_to_portal = false,
         status = case when f.kind = 'issued' and f.status = 'Issued' and exists (select 1 from public.ff_doc_files o where o.ff_shipment_id = f.ff_shipment_id and o.slot = f.slot
                         and o.kind = 'issued' and o.status = 'Issued' and o.deleted_at is null) then 'Superseded' else status end
   where id = p_id;
  perform set_config('app.key_change', v_key, true);
end $function$;
revoke all on function public.restore_ff_doc_file(uuid) from public, anon;
grant execute on function public.restore_ff_doc_file(uuid) to authenticated;

-- puts a file under another document of the same booking. The file itself, its uploader and its time stay; where it came from is kept on it.
create or replace function public._doc_move(p_id uuid, p_slot text, p_reason text, p_by text) returns void language plpgsql security definer set search_path to 'public' as $function$
declare f public.ff_doc_files%rowtype; v_ver int; v_key text := coalesce(current_setting('app.key_change', true), '');
begin
  select * into f from public.ff_doc_files where id = p_id for update;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = f.ff_shipment_id and slot = p_slot;
  perform set_config('app.key_change', '1', true);
  update public.ff_doc_files set slot = p_slot, version = v_ver, visible_to_portal = false, approved_at = null, approved_by_name = null,
         file_name = replace(f.file_name, '_' || f.slot || '_v' || f.version, '_' || p_slot || '_v' || v_ver),
         payload = coalesce(f.payload, '{}'::jsonb) || jsonb_build_object('moved', coalesce(f.payload -> 'moved', '[]'::jsonb)
           || jsonb_build_object('from', f.slot, 'version', f.version, 'by', p_by, 'at', now(), 'why', nullif(trim(p_reason), '')))
   where id = p_id;
  perform set_config('app.key_change', v_key, true);
end $function$;
revoke all on function public._doc_move(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.move_ff_doc_file(p_id uuid, p_slot text, p_reason text default null) returns void language plpgsql security definer set search_path to 'public' as $function$
declare f public.ff_doc_files%rowtype; v_type text; v_no text;
begin
  select * into f from public.ff_doc_files where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.is_rks_tenant(f.tenant_id) then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if f.kind <> 'upload' then raise exception 'A document made here keeps its place.' using errcode = 'restrict_violation'; end if;
  if f.slot = p_slot then return; end if;
  v_no := public._doc_take_off_no(p_id);
  if v_no is not null then raise exception '%', v_no using errcode = 'insufficient_privilege'; end if;
  select booking_type into v_type from public.ff_shipments where id = f.ff_shipment_id and deleted_at is null;
  if f.slot in ('TDS_LETTER', 'PAYMENT_PROOF') or p_slot in ('TDS_LETTER', 'PAYMENT_PROOF') then
    if not (f.slot in ('TDS_LETTER', 'PAYMENT_PROOF') and p_slot in ('TDS_LETTER', 'PAYMENT_PROOF')) then raise exception 'This file cannot be moved to that document.' using errcode = 'restrict_violation'; end if;
  elsif not (public.can('rb.documents.upload.use') or public.auth_role() = 'admin') then
    raise exception 'You do not have access to upload documents. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  elsif public.is_invoice_slot(f.slot) or f.slot in ('MSDS', 'STEP_FILE', 'JOB_ORDER') or not coalesce(p_slot = any (array['MBL', 'HBL', 'MBL_DRAFT', 'HBL_DRAFT', 'SI', 'VGM', 'SHIPPING_BILL', 'CI_PL', 'BOOKING_COPY',
            'BOOKING_REQUEST_MAIL', 'INSURANCE_CERT', 'COO', 'PHYTO_CERT', 'LC'] || case when v_type = 'Import' then array['CLP', 'DO', 'FREIGHT_CERT', 'OFFLOADING_LETTER'] else array['LEO', 'PRE_ALERT', 'CRO_FILE'] end), false) then
    raise exception 'This file cannot be moved to that document.' using errcode = 'restrict_violation';
  end if;
  perform public._doc_move(p_id, p_slot, p_reason, coalesce((select name from public.profiles where id = auth.uid()), 'Staff'));
end $function$;
revoke all on function public.move_ff_doc_file(uuid, text, text) from public, anon;
grant execute on function public.move_ff_doc_file(uuid, text, text) to authenticated;

-- the same paper on another booking: the same name carrying a number of five digits or more, or the very same name and size. Payment and TDS papers can cover several bookings.
create or replace function public._doc_base_name(p text) returns text language sql immutable set search_path to 'public' as $function$
  -- without the ending, and without the "(1)" a browser adds to a second download
  select regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p, '')), '\.[a-z0-9]{1,5}$', ''), '[ _]*[(_]\d{1,2}[)_]$', ''), '[^a-z0-9]+', '', 'g') $function$;
create or replace function public.ff_same_file_elsewhere(p_ff uuid, p_name text, p_size bigint) returns table(ref text, slot text) language sql stable security definer set search_path to 'public' as $function$
  select distinct s.ref, f.slot from public.ff_doc_files f join public.ff_shipments s on s.id = f.ff_shipment_id
   where f.tenant_id = public.auth_tenant_id() and public.is_rks_tenant(f.tenant_id) and public.is_staff() and public.acc_gate('rb.documents.view', false)
     and f.ff_shipment_id <> p_ff and f.deleted_at is null and s.deleted_at is null and not public._accounts_slot(f.slot) and f.slot <> 'STEP_FILE' and f.kind = 'upload'
     and public._doc_base_name(substring(f.storage_path from '/\d{10,}-([^/]+)$')) = public._doc_base_name(regexp_replace(p_name, '[^A-Za-z0-9._-]+', '_', 'g'))
     and (p_name ~ '\d{5}' or f.size_bytes = p_size)
   order by 1 limit 5 $function$;
revoke all on function public.ff_same_file_elsewhere(uuid, text, bigint) from public, anon;
grant execute on function public.ff_same_file_elsewhere(uuid, text, bigint) to authenticated;

-- customers' KYC papers
create table if not exists public.party_documents_removed (
  id uuid primary key, tenant_id uuid not null references public.tenants (id), party_id uuid not null, document_name text, removed_at timestamptz not null default now(),
  removed_by uuid, removed_by_name text, reason text, was jsonb not null);
create index if not exists party_documents_removed_party on public.party_documents_removed (party_id);
alter table public.party_documents_removed enable row level security;
revoke all on public.party_documents_removed from public, anon, authenticated;

create or replace function public.tg_party_document_kept() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  insert into public.party_documents_removed (id, tenant_id, party_id, document_name, removed_by, removed_by_name, reason, was)
  values (old.id, old.tenant_id, old.party_id, old.document_name, auth.uid(), (select name from public.profiles where id = auth.uid()), nullif(current_setting('app.doc_reason', true), ''), to_jsonb(old))
  on conflict (id) do update set removed_at = now(), removed_by = excluded.removed_by, removed_by_name = excluded.removed_by_name, reason = excluded.reason, was = excluded.was;
  return old;
end $function$;
revoke all on function public.tg_party_document_kept() from public, anon, authenticated;
drop trigger if exists party_document_kept on public.party_documents;
create trigger party_document_kept before delete on public.party_documents for each row execute function public.tg_party_document_kept();
drop policy if exists "papers are never deleted directly" on public.party_documents;
create policy "papers are never deleted directly" on public.party_documents as restrictive for delete to authenticated using (false);
drop policy if exists "party papers are kept" on storage.objects;
create policy "party papers are kept" on storage.objects as restrictive for delete to authenticated using (bucket_id <> 'party-documents');
drop policy if exists "party papers are not replaced" on storage.objects;
create policy "party papers are not replaced" on storage.objects as restrictive for update to authenticated using (bucket_id <> 'party-documents');

-- own uploads (uploaded_by holds the name on this table), or the Remove right, or an Admin
create or replace function public._party_paper_mine(p_by text) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select public.is_staff() and public.master_w('party_documents') and (public.auth_role() = 'admin' or public.can('rb.documents.remove.use')
      or p_by is not distinct from (select name from public.profiles where id = auth.uid())) $function$;
revoke all on function public._party_paper_mine(text) from public, anon, authenticated;

create or replace function public.remove_party_document(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $function$
declare d public.party_documents%rowtype;
begin
  select * into d from public.party_documents where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That paper was not found.' using errcode = 'no_data_found'; end if;
  if not public._party_paper_mine(d.uploaded_by) then raise exception 'You can remove only the papers you uploaded yourself. Ask an Admin for this one.' using errcode = 'insufficient_privilege'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why this paper is removed.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.doc_reason', trim(p_reason), true);
  delete from public.party_documents where id = p_id;
  perform set_config('app.doc_reason', '', true);
end $function$;

create or replace function public.removed_party_documents(p_party uuid) returns table(id uuid, document_name text, storage_path text, uploaded_by text, removed_at timestamptz, removed_by text, reason text, can_restore boolean)
language sql stable security definer set search_path to 'public' as $function$
  select r.id, r.document_name, r.was ->> 'storage_path', r.was ->> 'uploaded_by', r.removed_at, r.removed_by_name, r.reason, r.removed_by = auth.uid() and public.master_w('party_documents') or public._party_paper_mine(r.was ->> 'uploaded_by')
    from public.party_documents_removed r where r.party_id in (select p.id from public.parties p where p_party in (p.id, p.merged_into)) and r.tenant_id = public.auth_tenant_id() and public.is_staff() and public.can_read_masters() order by r.removed_at desc limit 100 $function$;

create or replace function public.restore_party_document(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
declare r public.party_documents_removed%rowtype;
begin
  select * into r from public.party_documents_removed where id = p_id and tenant_id = public.auth_tenant_id();
  if not found or not coalesce((select x.can_restore from public.removed_party_documents(r.party_id) x where x.id = p_id), false) then raise exception 'You cannot put this paper back. Ask an Admin.' using errcode = 'insufficient_privilege'; end if;
  -- the customer may have been merged into another since
  r.was := r.was || jsonb_build_object('party_id', (select coalesce(p.merged_into, p.id) from public.parties p where p.id = r.party_id));
  if r.was ->> 'party_id' is null then raise exception 'That customer is no longer in the list.' using errcode = 'no_data_found'; end if;
  insert into public.party_documents select * from jsonb_populate_record(null::public.party_documents, r.was);
  delete from public.party_documents_removed where id = p_id;
end $function$;
do $g$ declare f text; begin
  foreach f in array array['remove_party_document(uuid, text)', 'removed_party_documents(uuid)', 'restore_party_document(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop; end $g$;
