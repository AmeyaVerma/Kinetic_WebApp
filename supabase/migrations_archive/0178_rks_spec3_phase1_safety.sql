-- Spec v3, Phase 1: safety and live faults (RKS only; Kinetic rows and behaviour are unchanged).
-- C19/D6.2 who can read what | D6.4 audit rows cannot be changed | D6.5 exports logged | D6.8 companies stay apart
-- D6.9 data-use rule | B4/D6.9 employee KYC on with the four spec documents

------------------------------------------------------------ 1. Row-level security tightened (restrictive, RKS rows only)
-- Approvals: an Admin or Approver sees the queue; anyone else sees only their own requests (by user id, never by name).
drop policy if exists rks_approvals_read on public.approvals;
create policy rks_approvals_read on public.approvals as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or public.is_approver() or requested_by_user = auth.uid());
-- Only an Approver (or the requester withdrawing their own) may change an approval; only an Admin may delete one.
drop policy if exists rks_approvals_update on public.approvals;
create policy rks_approvals_update on public.approvals as restrictive for update
  using (not public.is_rks_tenant(tenant_id) or public.is_approver() or requested_by_user = auth.uid());
drop policy if exists rks_approvals_delete on public.approvals;
create policy rks_approvals_delete on public.approvals as restrictive for delete
  using (not public.is_rks_tenant(tenant_id) or public.auth_role() = 'admin');

-- The email outbox holds other people's messages: a person reads their own, an Admin reads all.
drop policy if exists rks_outbox_read on public.notification_outbox;
create policy rks_outbox_read on public.notification_outbox as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or public.auth_role() = 'admin' or recipient_user = auth.uid());

-- Employee records and leave: Admin and HR only in RKS (Finance read them in Kinetic and keeps doing so there). Pay and payroll are already Admin and HR only.
drop policy if exists rks_employees_read on public.employees;
create policy rks_employees_read on public.employees as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or public.auth_role() in ('admin', 'hr'));
drop policy if exists rks_leave_read on public.leave_requests;
create policy rks_leave_read on public.leave_requests as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or public.auth_role() in ('admin', 'hr'));

-- D6.8: nothing company-owned crosses between companies. Shared: parties (identity), Invoice Items, and public reference lists (ports, vessels, HS, currencies, units).
-- These company-owned masters and logs were readable from the other company's side; in RKS they now show RKS rows only.
do $do$
declare t text;
begin
  foreach t in array array['vendors', 'surveyors', 'cfs', 'empty_depots', 'portal_accounts', 'client_errors', 'login_history'] loop
    if to_regclass('public.' || t) is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'tenant_id') then
      execute format('drop policy if exists rks_company_only on public.%I', t);
      execute format('create policy rks_company_only on public.%I as restrictive for select using (not public.is_rks_tenant(public.auth_tenant_id()) or tenant_id = public.auth_tenant_id() %s)', t,
        case when t = 'login_history' then 'or user_id = auth.uid()' else '' end);
    end if;
  end loop;
end $do$;

------------------------------------------------------------ 2. Audit trail: who, what, old, new, time, device; nobody can edit or delete it
alter table public.audit_log add column if not exists device text;
create or replace function public.audit_row_change() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare rec_id uuid; ten_id uuid; v_dev text;
begin
  rec_id := coalesce((to_jsonb(new) ->> 'id')::uuid, (to_jsonb(old) ->> 'id')::uuid, (to_jsonb(new) ->> 'booking_id')::uuid, (to_jsonb(old) ->> 'booking_id')::uuid);
  ten_id := coalesce((to_jsonb(new) ->> 'tenant_id')::uuid, (to_jsonb(old) ->> 'tenant_id')::uuid, public.auth_tenant_id(), public.default_tenant_id());
  begin v_dev := nullif(left(current_setting('request.headers', true)::json ->> 'user-agent', 300), ''); exception when others then v_dev := null; end;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, old_data, new_data, device)
  values (ten_id, TG_TABLE_NAME, rec_id, TG_OP, auth.uid(), public.auth_role(),
    case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
    case when TG_OP in ('INSERT', 'UPDATE') then to_jsonb(new) else null end, v_dev);
  return coalesce(new, old);
end $fn$;

-- No update, delete or truncate by anyone: not an Admin, not the app's service key. The only way through is a database owner setting app.audit_reset in the same
-- transaction (the last-phase test-data reset); no request from the app can set it.
create or replace function public.tg_append_only() returns trigger language plpgsql as $fn$
begin
  if current_setting('app.audit_reset', true) = 'on' then return coalesce(old, new); end if;
  raise exception '% is append-only: rows cannot be changed or deleted.', tg_table_name using errcode = 'insufficient_privilege';
end $fn$;
drop trigger if exists audit_log_append_only on public.audit_log;
create trigger audit_log_append_only before update or delete on public.audit_log for each row execute function public.tg_append_only();
drop trigger if exists audit_log_no_truncate on public.audit_log;
create trigger audit_log_no_truncate before truncate on public.audit_log for each statement execute function public.tg_append_only();
revoke update, delete, truncate on public.audit_log from anon, authenticated;

------------------------------------------------------------ 3. Every export is logged
create table if not exists public.export_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  user_name text,
  kind text not null check (kind in ('csv', 'xlsx', 'pdf')),
  what text not null,
  row_count integer,
  device text,
  created_at timestamptz not null default now()
);
alter table public.export_log enable row level security;
drop policy if exists "admin read export log" on public.export_log;
create policy "admin read export log" on public.export_log for select using (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin');
revoke insert, update, delete, truncate on public.export_log from anon, authenticated;
drop trigger if exists export_log_append_only on public.export_log;
create trigger export_log_append_only before update or delete on public.export_log for each row execute function public.tg_append_only();
create or replace function public.log_export(p_kind text, p_what text, p_rows integer default null) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_dev text;
begin
  if auth.uid() is null or v_ten is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  if p_kind not in ('csv', 'xlsx', 'pdf') then raise exception 'Unknown export kind.' using errcode = 'restrict_violation'; end if;
  begin v_dev := nullif(left(current_setting('request.headers', true)::json ->> 'user-agent', 300), ''); exception when others then v_dev := null; end;
  insert into public.export_log (tenant_id, user_id, user_name, kind, what, row_count, device)
  values (v_ten, auth.uid(), (select name from public.profiles where id = auth.uid()), p_kind, left(coalesce(p_what, ''), 200), p_rows, v_dev);
end $fn$;
revoke all on function public.log_export(text, text, integer) from public, anon;
grant execute on function public.log_export(text, text, integer) to authenticated;

------------------------------------------------------------ 4. Data-use rule accepted at first login, and logged
create table if not exists public.data_use_acceptances (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  version text not null,
  accepted_at timestamptz not null default now(),
  device text,
  unique (tenant_id, user_id, version)
);
alter table public.data_use_acceptances enable row level security;
drop policy if exists "read own or admin acceptance" on public.data_use_acceptances;
create policy "read own or admin acceptance" on public.data_use_acceptances for select using (tenant_id = public.auth_tenant_id() and (user_id = auth.uid() or public.auth_role() = 'admin'));
revoke insert, update, delete, truncate on public.data_use_acceptances from anon, authenticated;
drop trigger if exists data_use_append_only on public.data_use_acceptances;
create trigger data_use_append_only before update or delete on public.data_use_acceptances for each row execute function public.tg_append_only();
drop trigger if exists data_use_audit on public.data_use_acceptances;
create trigger data_use_audit after insert on public.data_use_acceptances for each row execute function public.audit_row_change();

create or replace function public.data_use_needed(p_version text default 'v1') returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  select public.is_rks_tenant(public.auth_tenant_id()) and public.is_staff()
     and not exists (select 1 from public.data_use_acceptances a where a.user_id = auth.uid() and a.tenant_id = public.auth_tenant_id() and a.version = p_version)
$fn$;
revoke all on function public.data_use_needed(text) from public, anon;
grant execute on function public.data_use_needed(text) to authenticated;
create or replace function public.accept_data_use(p_version text default 'v1') returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_dev text;
begin
  if auth.uid() is null or v_ten is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  begin v_dev := nullif(left(current_setting('request.headers', true)::json ->> 'user-agent', 300), ''); exception when others then v_dev := null; end;
  insert into public.data_use_acceptances (tenant_id, user_id, version, device) values (v_ten, auth.uid(), p_version, v_dev) on conflict (tenant_id, user_id, version) do nothing;
end $fn$;
revoke all on function public.accept_data_use(text) from public, anon;
grant execute on function public.accept_data_use(text) to authenticated;
-- the existing test accounts keep working: they are recorded as pre-accepted (test-sales is left to test the screen)
insert into public.data_use_acceptances (tenant_id, user_id, version, device)
select m.tenant_id, m.user_id, 'v1', 'test account (pre-accepted)' from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and p.email like '%@kinetic-test.example' and p.email <> 'test-sales@kinetic-test.example'
on conflict do nothing;

------------------------------------------------------------ 5. Employee KYC switched ON for RKS: ID proof, address proof, photo, signed offer letter; files visible to Admin and HR only
update public.company_settings set require_employee_kyc = true where tenant_id in (select id from public.tenants where name ilike 'rks%');
alter table public.employee_kyc_files drop constraint if exists employee_kyc_files_slot_check;
alter table public.employee_kyc_files add constraint employee_kyc_files_slot_check check (slot in ('ID_PROOF', 'ADDRESS', 'PHOTO', 'OFFER_LETTER', 'PAN', 'AADHAAR', 'CHEQUE', 'RELIEVING'));

create or replace function public.kyc_add_file(p_slot text, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.kyc_tenant(); k public.employee_kyc%rowtype; v_ver integer;
begin
  if v_ten is null then raise exception 'You are not a member of a company.' using errcode = 'insufficient_privilege'; end if;
  insert into public.employee_kyc (tenant_id, user_id) values (v_ten, auth.uid()) on conflict (tenant_id, user_id) do nothing;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if k.status in ('Submitted', 'Approved') then raise exception 'Your KYC is already % and cannot be changed.', lower(k.status) using errcode = 'restrict_violation'; end if;
  if p_slot not in ('ID_PROOF', 'ADDRESS', 'PHOTO', 'OFFER_LETTER') then raise exception 'Unknown document type.' using errcode = 'restrict_violation'; end if;
  if split_part(p_path, '/', 1) <> v_ten::text or split_part(p_path, '/', 2) <> auth.uid()::text then raise exception 'That file is not in your folder.' using errcode = 'insufficient_privilege'; end if;
  if p_size > 10 * 1024 * 1024 then raise exception 'A file can be at most 10 MB.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only PDF, JPG or PNG files can be uploaded.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.employee_kyc_files where kyc_id = k.id and slot = p_slot;
  insert into public.employee_kyc_files (tenant_id, kyc_id, user_id, slot, version, file_name, content_type, size_bytes, storage_path) values (v_ten, k.id, auth.uid(), p_slot, v_ver, p_name, p_type, p_size, p_path);
  return v_ver;
end $fn$;

create or replace function public.kyc_submit() returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.kyc_tenant(); k public.employee_kyc%rowtype; v_missing text;
begin
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if not found then raise exception 'Upload the documents first.' using errcode = 'restrict_violation'; end if;
  if k.status in ('Submitted', 'Approved') then raise exception 'Your KYC is already %.', lower(k.status) using errcode = 'restrict_violation'; end if;
  select string_agg(case s when 'ID_PROOF' then 'ID proof' when 'ADDRESS' then 'address proof' when 'PHOTO' then 'photo' else 'signed offer letter' end, ', ')
    into v_missing from unnest(array['ID_PROOF', 'ADDRESS', 'PHOTO', 'OFFER_LETTER']) s where not exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = s);
  if v_missing is not null then raise exception 'Upload these first: %.', v_missing using errcode = 'restrict_violation'; end if;
  update public.employee_kyc set status = 'Submitted', submitted_at = now(), reject_reason = null where id = k.id;
end $fn$;

drop policy if exists "kyc read own or admin" on public.employee_kyc;
create policy "kyc read own or admin or hr" on public.employee_kyc for select
  using (tenant_id = (select public.kyc_tenant()) and (user_id = auth.uid() or (select public.auth_role()) in ('admin', 'hr')));
drop policy if exists "kyc files read own or admin" on public.employee_kyc_files;
create policy "kyc files read own or admin or hr" on public.employee_kyc_files for select
  using (tenant_id = (select public.kyc_tenant()) and (user_id = auth.uid() or (select public.auth_role()) in ('admin', 'hr')));
drop policy if exists "kyc files read admin" on storage.objects;
create policy "kyc files read admin or hr" on storage.objects for select
  using (bucket_id = 'kyc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) in ('admin', 'hr'));
