-- RKS Phase 2 (first, additive step): per-person per-tab access ticks (enforced on the server), employee KYC with private files, suspend / reactivate.
-- Nothing existing is changed for Kinetic: has_tab() returns true for every non-RKS company, and the new restrictive policies apply to RKS rows only.
-- Ticks are enforced here first on the RKS modules (Agents data, Invoicing); other tables follow step by step.

create or replace function public.tab_default(p_role text, p_tab text) returns boolean language sql immutable as $$
  select case p_role
    when 'admin' then true
    when 'management' then true                      -- shown as "Admin (read-only)"; the role stays as it is for now
    when 'ops' then p_tab in ('freight', 'tracker')
    when 'finance' then p_tab in ('freight', 'accounts')
    when 'documentation' then p_tab in ('freight', 'customers', 'rks_agents')
    else false end
$$;

create table if not exists public.tab_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  tab text not null check (tab in ('freight', 'tracker', 'accounts', 'customers', 'rks_agents', 'soa', 'reports', 'master', 'approvals', 'users', 'documents', 'lifecycle')),
  granted boolean not null,
  updated_by text,
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id, tab)
);
alter table public.tab_grants enable row level security;
drop policy if exists "read own or admin tab grants" on public.tab_grants;
create policy "read own or admin tab grants" on public.tab_grants for select
  using (tenant_id = (select public.auth_tenant_id()) and (user_id = auth.uid() or (select public.auth_role()) = 'admin'));
drop trigger if exists tab_grants_audit on public.tab_grants;
create trigger tab_grants_audit after insert or update or delete on public.tab_grants for each row execute function public.audit_row_change();

-- the one test every RKS module check uses: Pending KYC, Rejected and Suspended people get nothing; Admin everything; otherwise the explicit tick, else the role's default
create or replace function public.has_tab(p_tab text) returns boolean
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_status text; v_g boolean;
begin
  if auth.uid() is null then return true; end if;
  if not public.is_rks_tenant(v_ten) then return true; end if;
  if v_role in ('customer', 'agent') then return true; end if;   -- portal people have their own scoped rules
  select status into v_status from public.profiles where id = auth.uid();
  if v_status in ('Pending KYC', 'Rejected', 'Suspended') then return false; end if;
  if v_role = 'admin' then return true; end if;
  select granted into v_g from public.tab_grants where tenant_id = v_ten and user_id = auth.uid() and tab = p_tab;
  if found then return v_g; end if;
  return public.tab_default(v_role, p_tab);
end $fn$;
revoke all on function public.has_tab(text) from public, anon;
grant execute on function public.has_tab(text) to authenticated;

-- Admin ticks or unticks one tab for one person in the active company; the audit trigger records who, what, before and after
create or replace function public.set_tab_grant(p_user uuid, p_tab text, p_granted boolean) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.memberships where user_id = p_user and tenant_id = v_ten) then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.tab_grants (tenant_id, user_id, tab, granted, updated_by) values (v_ten, p_user, p_tab, p_granted, v_me)
  on conflict (tenant_id, user_id, tab) do update set granted = excluded.granted, updated_by = excluded.updated_by, updated_at = now();
end $fn$;
revoke all on function public.set_tab_grant(uuid, text, boolean) from public, anon;
grant execute on function public.set_tab_grant(uuid, text, boolean) to authenticated;

-- a change of role goes back to that role's defaults (the Admin confirms in the screen first)
create or replace function public.reset_tab_grants(p_user uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  delete from public.tab_grants where user_id = p_user and tenant_id = public.auth_tenant_id();
end $fn$;
revoke all on function public.reset_tab_grants(uuid) from public, anon;
grant execute on function public.reset_tab_grants(uuid) to authenticated;

-- Suspend cuts access at once (has_tab and the screens read the status on every request); Reactivate restores the same ticks
create or replace function public.set_person_status(p_user uuid, p_status text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change a person''s status.' using errcode = 'insufficient_privilege'; end if;
  if p_status not in ('Active', 'Suspended') then raise exception 'Choose Active or Suspended.' using errcode = 'restrict_violation'; end if;
  if p_user = auth.uid() then raise exception 'You cannot suspend yourself.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.memberships where user_id = p_user and tenant_id = public.auth_tenant_id()) then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  update public.profiles set status = p_status where id = p_user;
end $fn$;
revoke all on function public.set_person_status(uuid, text) from public, anon;
grant execute on function public.set_person_status(uuid, text) to authenticated;

------------------------------------------------------------ Employee KYC (every employee except Admins)
create table if not exists public.employee_kyc (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  status text not null default 'Pending' check (status in ('Pending', 'Submitted', 'Approved', 'Rejected')),
  pan text,
  aadhaar_last4 text check (aadhaar_last4 is null or aadhaar_last4 ~ '^[0-9]{4}$'),
  aadhaar_hash text,
  submitted_at timestamptz,
  decided_by text,
  decided_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);
create table if not exists public.employee_kyc_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  kyc_id uuid not null references public.employee_kyc(id) on delete cascade,
  user_id uuid not null,
  slot text not null check (slot in ('PAN', 'AADHAAR', 'PHOTO', 'ADDRESS', 'CHEQUE', 'RELIEVING')),
  version integer not null,
  file_name text not null,
  content_type text,
  size_bytes bigint,
  storage_path text not null,
  uploaded_at timestamptz not null default now(),
  unique (kyc_id, slot, version)
);
alter table public.employee_kyc enable row level security;
alter table public.employee_kyc_files enable row level security;
-- a person sees only their own KYC status (and which slots are filled); an Admin of the company sees all. The files themselves open only for an Admin (bucket rule below).
drop policy if exists "kyc read own or admin" on public.employee_kyc;
create policy "kyc read own or admin" on public.employee_kyc for select using (tenant_id = (select public.auth_tenant_id()) and (user_id = auth.uid() or (select public.auth_role()) = 'admin'));
drop policy if exists "kyc files read own or admin" on public.employee_kyc_files;
create policy "kyc files read own or admin" on public.employee_kyc_files for select using (tenant_id = (select public.auth_tenant_id()) and (user_id = auth.uid() or (select public.auth_role()) = 'admin'));
drop trigger if exists employee_kyc_audit on public.employee_kyc;
create trigger employee_kyc_audit after insert or update or delete on public.employee_kyc for each row execute function public.audit_row_change();

insert into storage.buckets (id, name, public) values ('kyc-files', 'kyc-files', false) on conflict (id) do nothing;
drop policy if exists "kyc files upload own" on storage.objects;
create policy "kyc files upload own" on storage.objects for insert
  with check (bucket_id = 'kyc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = auth.uid()::text);
drop policy if exists "kyc files read admin" on storage.objects;
create policy "kyc files read admin" on storage.objects for select
  using (bucket_id = 'kyc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) = 'admin');

create or replace function public.kyc_save_details(p_pan text, p_aadhaar text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_digits text := regexp_replace(coalesce(p_aadhaar, ''), '\s', '', 'g'); k public.employee_kyc%rowtype;
begin
  if public.auth_role() = 'admin' then raise exception 'Admins do not need KYC.' using errcode = 'restrict_violation'; end if;
  if upper(trim(coalesce(p_pan, ''))) !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then raise exception 'The PAN must look like ABCDE1234F.' using errcode = 'restrict_violation'; end if;
  if v_digits !~ '^[0-9]{12}$' then raise exception 'The Aadhaar number must be 12 digits.' using errcode = 'restrict_violation'; end if;
  insert into public.employee_kyc (tenant_id, user_id) values (v_ten, auth.uid()) on conflict (tenant_id, user_id) do nothing;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if k.status in ('Submitted', 'Approved') then raise exception 'Your KYC is already % and cannot be changed.', lower(k.status) using errcode = 'restrict_violation'; end if;
  -- only the last four digits are kept (and a hash to catch a repeated number); the full number is never stored
  update public.employee_kyc set pan = upper(trim(p_pan)), aadhaar_last4 = right(v_digits, 4), aadhaar_hash = encode(extensions.digest(v_digits, 'sha256'), 'hex') where id = k.id;
end $fn$;
revoke all on function public.kyc_save_details(text, text) from public, anon;
grant execute on function public.kyc_save_details(text, text) to authenticated;

create or replace function public.kyc_add_file(p_slot text, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); k public.employee_kyc%rowtype; v_ver integer;
begin
  insert into public.employee_kyc (tenant_id, user_id) values (v_ten, auth.uid()) on conflict (tenant_id, user_id) do nothing;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if k.status in ('Submitted', 'Approved') then raise exception 'Your KYC is already % and cannot be changed.', lower(k.status) using errcode = 'restrict_violation'; end if;
  if p_slot not in ('PAN', 'AADHAAR', 'PHOTO', 'ADDRESS', 'CHEQUE', 'RELIEVING') then raise exception 'Unknown document type.' using errcode = 'restrict_violation'; end if;
  if split_part(p_path, '/', 1) <> v_ten::text or split_part(p_path, '/', 2) <> auth.uid()::text then raise exception 'That file is not in your folder.' using errcode = 'insufficient_privilege'; end if;
  if p_size > 10 * 1024 * 1024 then raise exception 'A file can be at most 10 MB.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only PDF, JPG or PNG files can be uploaded.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.employee_kyc_files where kyc_id = k.id and slot = p_slot;
  insert into public.employee_kyc_files (tenant_id, kyc_id, user_id, slot, version, file_name, content_type, size_bytes, storage_path) values (v_ten, k.id, auth.uid(), p_slot, v_ver, p_name, p_type, p_size, p_path);
  return v_ver;
end $fn$;
revoke all on function public.kyc_add_file(text, text, text, bigint, text) from public, anon;
grant execute on function public.kyc_add_file(text, text, text, bigint, text) to authenticated;

create or replace function public.kyc_submit() returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); k public.employee_kyc%rowtype; v_missing text;
begin
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if not found then raise exception 'Fill in your details and upload the documents first.' using errcode = 'restrict_violation'; end if;
  if k.status in ('Submitted', 'Approved') then raise exception 'Your KYC is already %.', lower(k.status) using errcode = 'restrict_violation'; end if;
  if k.pan is null or k.aadhaar_last4 is null then raise exception 'Enter your PAN and Aadhaar number.' using errcode = 'restrict_violation'; end if;
  select string_agg(s, ', ') into v_missing from unnest(array['PAN', 'AADHAAR', 'PHOTO', 'ADDRESS']) s where not exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = s);
  if v_missing is not null then raise exception 'Upload these first: %.', v_missing using errcode = 'restrict_violation'; end if;
  update public.employee_kyc set status = 'Submitted', submitted_at = now(), reject_reason = null where id = k.id;
  update public.profiles set status = 'Pending KYC' where id = auth.uid();
end $fn$;
revoke all on function public.kyc_submit() from public, anon;
grant execute on function public.kyc_submit() to authenticated;

create or replace function public.kyc_decide(p_user uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); k public.employee_kyc%rowtype; v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide a KYC.' using errcode = 'insufficient_privilege'; end if;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = p_user;
  if not found or k.status <> 'Submitted' then raise exception 'There is no submitted KYC for that person.' using errcode = 'no_data_found'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for rejecting.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.employee_kyc set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = v_me, decided_at = now(), reject_reason = case when p_approve then null else trim(p_reason) end where id = k.id;
  update public.profiles set status = case when p_approve then 'Active' else 'Rejected' end where id = p_user;
end $fn$;
revoke all on function public.kyc_decide(uuid, boolean, text) from public, anon;
grant execute on function public.kyc_decide(uuid, boolean, text) to authenticated;

------------------------------------------------------------ server enforcement of the ticks, RKS modules first (RESTRICTIVE: they only narrow, and only for RKS rows)
drop policy if exists "rks tab agents contacts" on public.agent_contacts;
create policy "rks tab agents contacts" on public.agent_contacts as restrictive for select
  using (exists (select 1 from public.agents a where a.id = agent_id and (not public.is_rks_tenant(a.tenant_id) or (select public.has_tab('rks_agents')))));
drop policy if exists "rks tab agent notes" on public.agent_notes;
create policy "rks tab agent notes" on public.agent_notes as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('rks_agents')));
drop policy if exists "rks tab agent docs" on public.agent_doc_files;
create policy "rks tab agent docs" on public.agent_doc_files as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('rks_agents')));
drop policy if exists "rks tab invoices" on public.invoices;
create policy "rks tab invoices" on public.invoices as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('accounts')));
drop policy if exists "rks tab invoice lines" on public.invoice_lines;
create policy "rks tab invoice lines" on public.invoice_lines as restrictive for select
  using (exists (select 1 from public.invoices i where i.id = invoice_id and (not public.is_rks_tenant(i.tenant_id) or (select public.has_tab('accounts')))));
