-- 1015 RKS: uploading a document never needs an approval; replacing or removing an important document (staff KYC) does.
-- Ameya, 14 Dec: "please remove all approvals for uploading documents anywhere, staff would need only approval to remove or
-- replace important docs like their kyc and stuff thats all. For rks"
--
-- What RKS had before this file (live, read 14 Dec):
--   * Master documents (CFS, empty depot and surveyor documents) already save without an approval on RKS (0837). Unchanged.
--   * Party "Document Space" uploads raise no approval in the database (the screen only added a local note; the screen change
--     is in the same commit as this file). Unchanged here.
--   * Agent documents: upload is free; only an Admin can delete (with a reason). Unchanged.
--   * Booking documents: upload is free; the "Approved" mark on a booking document is a review mark, not a gate. Unchanged.
--   * Staff KYC: the employee uploads, then "Submit for approval" waits for an Admin (kyc_decide). This file changes that.
--
-- What this file does, RKS only (public.is_rks_tenant). Kinetic and Fedrex keep every rule as it is.
--   1. kyc_submit: on RKS the KYC is accepted as soon as it is complete (PAN and Aadhaar numbers and the five required
--      documents, the same checks as before). Status goes straight to Approved, and a "Pending KYC" person becomes Active.
--      Elsewhere it still goes to Submitted for an Admin.
--   2. guard_profile_self_update: one narrow opening for step 1 only (Pending KYC -> Active, own row, nothing else changes,
--      and only while kyc_submit has set app.kyc_self_approve inside its own transaction). Every other rule is the same text.
--   3. kyc_add_file: on RKS, after the KYC is approved, a document for a slot that is still empty can be uploaded freely
--      (an upload). A slot that already holds a document can't be overwritten: the employee asks to replace it (step 5).
--   4. employee_kyc_change_requests: the staff member's request to replace or remove one KYC document, waiting for an Admin.
--   5. kyc_request_change / kyc_withdraw_change (employee) and kyc_decide_change (Admin). On approval a replacement becomes
--      the slot's new version (older versions stay, as with every KYC upload); a removal takes the slot's files off the KYC
--      (what was removed is kept on the request row). If a required document is removed, the KYC goes back to Pending so
--      the employee uploads a new one and submits again (accepted at once on RKS; the person stays Active).
--
-- Not changed: approval_matrix() (no approval row is added or dropped, so "Hold a booking" and the rest are untouched),
-- the approvals table and its entity types, kyc_decide (still used for any KYC already Submitted), kyc_save_details.
-- Nothing in this file runs on live until Ameya says so.

-- 1. kyc_submit -------------------------------------------------------------------------------------------------------------
create or replace function public.kyc_submit() returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kyc_tenant(); k public.employee_kyc%rowtype; v_missing text;
begin
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if not found then raise exception 'Upload the documents first.' using errcode = 'restrict_violation'; end if;
  if k.status in ('Submitted', 'Approved') then raise exception 'Your KYC is already %.', lower(k.status) using errcode = 'restrict_violation'; end if;
  if coalesce(k.pan, '') = '' or coalesce(k.aadhaar_last4, '') = '' then raise exception 'Save your PAN and Aadhaar numbers first.' using errcode = 'restrict_violation'; end if;
  select string_agg(case s when 'PAN' then 'PAN card' when 'AADHAAR' then 'Aadhaar card' when 'ADDRESS' then 'address proof' when 'PHOTO' then 'photo' else 'signed offer letter' end, ', ')
    into v_missing from unnest(array['PAN', 'AADHAAR', 'ADDRESS', 'PHOTO', 'OFFER_LETTER']) s where not exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = s);
  if v_missing is not null then raise exception 'Upload these first: %.', v_missing using errcode = 'restrict_violation'; end if;
  if public.is_rks_tenant(v_ten) then
    -- 1015: RKS needs no approval to upload KYC documents. Complete means accepted.
    update public.employee_kyc set status = 'Approved', submitted_at = now(), decided_by = 'No approval needed', decided_at = now(), reject_reason = null where id = k.id;
    perform set_config('app.kyc_self_approve', '1', true);
    update public.profiles set status = 'Active' where id = auth.uid() and status = 'Pending KYC';
    perform set_config('app.kyc_self_approve', '', true);
    return;
  end if;
  update public.employee_kyc set status = 'Submitted', submitted_at = now(), reject_reason = null where id = k.id;
end $$;

-- 2. guard_profile_self_update (live text, plus the 1015 block) --------------------------------------------------------------
create or replace function public.guard_profile_self_update() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if public.is_admin() then
    return new;
  end if;
  if current_setting('app.end_access', true) = '1' and new.status = 'Suspended'
     and new.role is not distinct from old.role and new.tenant_id is not distinct from old.tenant_id then
    return new;
  end if;
  -- 1015: an RKS employee's complete KYC makes them Active (kyc_submit sets this flag for its own update only)
  if current_setting('app.kyc_self_approve', true) = '1' and new.id = auth.uid()
     and old.status = 'Pending KYC' and new.status = 'Active'
     and new.role is not distinct from old.role and new.tenant_id is not distinct from old.tenant_id
     and new.active_tenant_id is not distinct from old.active_tenant_id then
    return new;
  end if;
  if new.role is distinct from old.role then
    raise exception 'Only an Admin can change a role' using errcode = '42501';
  end if;
  if new.tenant_id is distinct from old.tenant_id then
    raise exception 'Only an Admin can move a user between companies' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    raise exception 'Only an Admin can change an account status' using errcode = '42501';
  end if;
  if new.active_tenant_id is distinct from old.active_tenant_id
     and new.active_tenant_id is not null
     and not public.is_member_of(new.active_tenant_id) then
    raise exception 'You do not have access to that company' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- 3. kyc_add_file ---------------------------------------------------------------------------------------------------------
create or replace function public.kyc_add_file(p_slot text, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kyc_tenant(); k public.employee_kyc%rowtype; v_ver integer; v_has boolean;
begin
  if v_ten is null then raise exception 'You are not a member of a company.' using errcode = 'insufficient_privilege'; end if;
  insert into public.employee_kyc (tenant_id, user_id) values (v_ten, auth.uid()) on conflict (tenant_id, user_id) do nothing;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if k.status in ('Submitted', 'Approved') then
    v_has := exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = p_slot);
    if public.is_rks_tenant(v_ten) and k.status = 'Approved' and v_has then
      raise exception 'This document is already on your KYC. To change it, use Replace: an Admin approves the new file.' using errcode = 'restrict_violation';
    elsif not (public.is_rks_tenant(v_ten) and k.status = 'Approved') then  -- 1015: on RKS an empty slot is a plain upload
      raise exception 'Your KYC is already % and cannot be changed.', lower(k.status) using errcode = 'restrict_violation';
    end if;
  end if;
  if p_slot not in ('PAN', 'AADHAAR', 'ID_PROOF', 'ADDRESS', 'PHOTO', 'OFFER_LETTER') then raise exception 'Unknown document type.' using errcode = 'restrict_violation'; end if;
  if split_part(p_path, '/', 1) <> v_ten::text or split_part(p_path, '/', 2) <> auth.uid()::text then raise exception 'That file is not in your folder.' using errcode = 'insufficient_privilege'; end if;
  if p_size > 10 * 1024 * 1024 then raise exception 'A file can be at most 10 MB.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only PDF, JPG or PNG files can be uploaded.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.employee_kyc_files where kyc_id = k.id and slot = p_slot;
  insert into public.employee_kyc_files (tenant_id, kyc_id, user_id, slot, version, file_name, content_type, size_bytes, storage_path) values (v_ten, k.id, auth.uid(), p_slot, v_ver, p_name, p_type, p_size, p_path);
  return v_ver;
end $$;

-- 4. The requests -----------------------------------------------------------------------------------------------------------
create table if not exists public.employee_kyc_change_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kyc_id uuid not null references public.employee_kyc(id) on delete cascade,
  user_id uuid not null,
  slot text not null check (slot in ('PAN', 'AADHAAR', 'ID_PROOF', 'ADDRESS', 'PHOTO', 'OFFER_LETTER')),
  action text not null check (action in ('replace', 'remove')),
  file_name text,
  content_type text,
  size_bytes bigint,
  storage_path text,
  reason text not null,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Withdrawn')),
  requested_by_name text,
  requested_at timestamptz not null default now(),
  decided_by text,
  decided_at timestamptz,
  reject_reason text,
  removed_files jsonb,
  constraint employee_kyc_change_requests_file check (action = 'remove' or storage_path is not null)
);
create unique index if not exists employee_kyc_change_requests_one_pending on public.employee_kyc_change_requests (kyc_id, slot) where status = 'Pending';
create index if not exists employee_kyc_change_requests_tenant_status on public.employee_kyc_change_requests (tenant_id, status);
alter table public.employee_kyc_change_requests enable row level security;
drop policy if exists "kyc change requests read own or admin or hr" on public.employee_kyc_change_requests;
create policy "kyc change requests read own or admin or hr" on public.employee_kyc_change_requests for select to authenticated
  using ((tenant_id = (select public.kyc_tenant())) and ((user_id = (select auth.uid())) or (select (public.is_admin() or public.can('hr.employees.view')))));
-- written only through the functions below
revoke insert, update, delete, truncate on public.employee_kyc_change_requests from anon, authenticated;
revoke all on public.employee_kyc_change_requests from anon;
grant select on public.employee_kyc_change_requests to authenticated;
drop trigger if exists employee_kyc_change_requests_audit on public.employee_kyc_change_requests;
create trigger employee_kyc_change_requests_audit after insert or delete or update on public.employee_kyc_change_requests for each row execute function public.audit_row_change();

create or replace function public.kyc_slot_label(p_slot text) returns text language sql immutable set search_path to 'public' as $$
  select case p_slot when 'PAN' then 'PAN card' when 'AADHAAR' then 'Aadhaar card' when 'ADDRESS' then 'address proof' when 'PHOTO' then 'photo'
                     when 'OFFER_LETTER' then 'signed offer letter' when 'ID_PROOF' then 'other ID' else lower(coalesce(p_slot, 'document')) end
$$;

-- 5a. Employee asks to replace or remove one KYC document ----------------------------------------------------------------
create or replace function public.kyc_request_change(p_slot text, p_action text, p_reason text,
  p_path text default null, p_name text default null, p_size bigint default null, p_type text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.kyc_tenant(); k public.employee_kyc%rowtype; v_me text; v_id uuid;
begin
  if v_ten is null then raise exception 'You are not a member of a company.' using errcode = 'insufficient_privilege'; end if;
  if not public.is_rks_tenant(v_ten) then raise exception 'Asking to change a KYC document is not switched on for this company.' using errcode = 'insufficient_privilege'; end if;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if not found then raise exception 'You have no KYC yet. Upload your documents first.' using errcode = 'no_data_found'; end if;
  if k.status not in ('Submitted', 'Approved') then raise exception 'Your KYC is not complete yet, so you can change your documents yourself.' using errcode = 'restrict_violation'; end if;
  if p_slot not in ('PAN', 'AADHAAR', 'ID_PROOF', 'ADDRESS', 'PHOTO', 'OFFER_LETTER') then raise exception 'Unknown document type.' using errcode = 'restrict_violation'; end if;
  if p_action not in ('replace', 'remove') then raise exception 'Choose replace or remove.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = p_slot) then
    raise exception 'There is no % on your KYC. Upload it directly; no approval is needed.', public.kyc_slot_label(p_slot) using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from public.employee_kyc_change_requests r where r.kyc_id = k.id and r.slot = p_slot and r.status = 'Pending') then
    raise exception 'A request for your % is already waiting for an Admin.', public.kyc_slot_label(p_slot) using errcode = 'restrict_violation';
  end if;
  if p_action = 'replace' then
    if coalesce(p_path, '') = '' then raise exception 'Choose the new file.' using errcode = 'restrict_violation'; end if;
    if split_part(p_path, '/', 1) <> v_ten::text or split_part(p_path, '/', 2) <> auth.uid()::text then raise exception 'That file is not in your folder.' using errcode = 'insufficient_privilege'; end if;
    if coalesce(p_size, 0) > 10 * 1024 * 1024 then raise exception 'A file can be at most 10 MB.' using errcode = 'restrict_violation'; end if;
    if coalesce(p_type, '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only PDF, JPG or PNG files can be uploaded.' using errcode = 'restrict_violation'; end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.employee_kyc_change_requests (tenant_id, kyc_id, user_id, slot, action, file_name, content_type, size_bytes, storage_path, reason, requested_by_name)
  values (v_ten, k.id, auth.uid(), p_slot, p_action,
          case when p_action = 'replace' then p_name end, case when p_action = 'replace' then p_type end,
          case when p_action = 'replace' then p_size end, case when p_action = 'replace' then p_path end,
          trim(p_reason), coalesce(v_me, 'Staff'))
  returning id into v_id;
  perform public.notify_admins(v_ten, 'approval_waiting', 'KYC change waiting',
    coalesce(v_me, 'An employee') || ' asks to ' || p_action || ' their ' || public.kyc_slot_label(p_slot) || ' · ' || trim(p_reason), '/admin/users');
  return v_id;
end $$;

-- 5b. Employee takes back their own waiting request ------------------------------------------------------------------------
create or replace function public.kyc_withdraw_change(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  update public.employee_kyc_change_requests set status = 'Withdrawn', decided_at = now(), decided_by = 'Withdrawn by the employee'
   where id = p_id and user_id = auth.uid() and tenant_id = public.kyc_tenant() and status = 'Pending';
  if not found then raise exception 'There is no waiting request to take back.' using errcode = 'no_data_found'; end if;
end $$;

-- 5c. Admin decides ---------------------------------------------------------------------------------------------------------
create or replace function public.kyc_decide_change(p_id uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); r public.employee_kyc_change_requests%rowtype; v_me text; v_ver integer; v_removed jsonb;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide a KYC change.' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.employee_kyc_change_requests where id = p_id and tenant_id = v_ten for update;
  if not found or r.status <> 'Pending' then raise exception 'There is no waiting KYC change with that id.' using errcode = 'no_data_found'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for rejecting.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_approve then
    if r.action = 'replace' then
      select coalesce(max(version), 0) + 1 into v_ver from public.employee_kyc_files where kyc_id = r.kyc_id and slot = r.slot;
      insert into public.employee_kyc_files (tenant_id, kyc_id, user_id, slot, version, file_name, content_type, size_bytes, storage_path)
      values (r.tenant_id, r.kyc_id, r.user_id, r.slot, v_ver, r.file_name, r.content_type, r.size_bytes, r.storage_path);
    else
      select coalesce(jsonb_agg(jsonb_build_object('version', f.version, 'file_name', f.file_name, 'storage_path', f.storage_path, 'uploaded_at', f.uploaded_at) order by f.version), '[]'::jsonb)
        into v_removed from public.employee_kyc_files f where f.kyc_id = r.kyc_id and f.slot = r.slot;
      delete from public.employee_kyc_files where kyc_id = r.kyc_id and slot = r.slot;
      -- a required document is gone: the KYC is incomplete again, so the employee uploads a new one and submits (the person stays Active)
      if r.slot in ('PAN', 'AADHAAR', 'ADDRESS', 'PHOTO', 'OFFER_LETTER') then
        update public.employee_kyc set status = 'Pending', reject_reason = null where id = r.kyc_id and status in ('Submitted', 'Approved');
      end if;
    end if;
  end if;
  update public.employee_kyc_change_requests
     set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else trim(p_reason) end, removed_files = v_removed
   where id = r.id;
  perform public.notify_user(r.tenant_id, r.user_id, 'kyc_change',
    case when p_approve then 'KYC change approved' else 'KYC change rejected' end,
    'Your request to ' || r.action || ' your ' || public.kyc_slot_label(r.slot) || case when p_approve then ' was approved.' else ' was rejected: ' || trim(p_reason) end,
    '/my-kyc');
end $$;

revoke all on function public.kyc_request_change(text, text, text, text, text, bigint, text) from public, anon;
revoke all on function public.kyc_withdraw_change(uuid) from public, anon;
revoke all on function public.kyc_decide_change(uuid, boolean, text) from public, anon;
grant execute on function public.kyc_request_change(text, text, text, text, text, bigint, text) to authenticated;
grant execute on function public.kyc_withdraw_change(uuid) to authenticated;
grant execute on function public.kyc_decide_change(uuid, boolean, text) to authenticated;
