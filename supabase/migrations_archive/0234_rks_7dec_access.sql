-- 0234: Siddharth's 7 Dec changes, batch 4 (access). RKS only; Kinetic keeps its behaviour.
--  1. Phase 32: per person, per module, a VIEW tick and an EDIT tick. The role sets the defaults, and a person's ticks override them.
--               Both are enforced on the SERVER:
--               - View: the existing has_tab() checks in the row policies (plus two new modules, Containers and Rates).
--               - Edit: a BEFORE trigger on each module's tables refuses an insert, update or delete by someone without Edit, whether it
--                 comes from the screen, an RPC or a direct API call. Writes made by the database itself (a trigger acting on another
--                 table, or a flow that sets an app.* bypass) are not re-checked.
--               Every change of a tick is in the audit trail (tab_grants is audited).
--               Modules: Bookings (freight), Containers, Documents, Invoicing/Accounts (accounts), Rates, Customers, Agents (rks_agents),
--               Lifecycle, Tracker (view only). SOA, Reports, Master Data, Approvals and Users & Roles stay Admin only (0231).
--  2. Phase 30: KYC can be approved only when the PAN number and Aadhaar (last 4) are filled AND a PAN card and an Aadhaar card are uploaded.

-- 1a. Edit ticks ----------------------------------------------------------------------------------------------------------------------
alter table public.tab_grants add column if not exists can_edit boolean;   -- null = the role's default
-- Containers and Rates become their own access rows (they fall back to Freight when not set).
alter table public.tab_grants drop constraint if exists tab_grants_tab_check;
alter table public.tab_grants add constraint tab_grants_tab_check check (tab = any (array['freight', 'containers', 'rates', 'tracker', 'accounts', 'customers', 'rks_agents', 'soa', 'reports', 'master', 'approvals', 'users', 'documents', 'lifecycle']));

-- Which modules a role may change by default (it must also see the module). Tracker is view only. Management is read-only.
create or replace function public.tab_edit_default(p_role text, p_tab text) returns boolean
language sql immutable as $$
  select case
    when p_role = 'admin' then true
    when p_role = 'management' then false
    when p_tab in ('tracker') then false
    else true end
$$;

-- has_tab: unchanged, except the two new modules: Containers and Rates follow Bookings (freight) unless a person has their own tick.
create or replace function public.has_tab(p_tab text) returns boolean
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_status text; v_g boolean;
begin
  if auth.uid() is null then return true; end if;
  select status into v_status from public.profiles where id = auth.uid();
  if v_status in ('Pending KYC', 'Rejected', 'Suspended') then return false; end if;
  if not public.is_rks_tenant(v_ten) then return true; end if;
  if v_role in ('customer', 'agent') then return true; end if;
  if v_role = 'admin' then return true; end if;
  if p_tab in ('approvals', 'reports', 'master', 'users') then return false; end if;  -- 7 Dec: Control is Admin only
  select granted into v_g from public.tab_grants where tenant_id = v_ten and user_id = auth.uid() and tab = p_tab;
  if found then return v_g; end if;
  if p_tab in ('containers', 'rates') then return public.has_tab('freight'); end if;
  return public.tab_default(v_role, p_tab);
end $function$;

create or replace function public.has_tab_edit(p_tab text) returns boolean
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_e boolean;
begin
  if auth.uid() is null then return true; end if;
  if not public.is_rks_tenant(v_ten) then return true; end if;
  if v_role in ('customer', 'agent') then return true; end if;   -- portal writes have their own policies
  if not public.has_tab(p_tab) then return false; end if;
  if v_role = 'admin' then return true; end if;
  select can_edit into v_e from public.tab_grants where tenant_id = v_ten and user_id = auth.uid() and tab = p_tab;
  if v_e is not null then return v_e; end if;
  if p_tab in ('containers', 'rates') then return public.has_tab_edit('freight'); end if;
  return public.tab_edit_default(v_role, p_tab);
end $function$;
revoke all on function public.has_tab_edit(text) from public, anon;
grant execute on function public.has_tab_edit(text) to authenticated;

-- One call sets both ticks. No View means no Edit.
create or replace function public.set_tab_access(p_user uuid, p_tab text, p_view boolean, p_edit boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.memberships where user_id = p_user and tenant_id = v_ten) then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  if p_tab not in ('freight', 'containers', 'documents', 'accounts', 'rates', 'customers', 'rks_agents', 'lifecycle', 'tracker', 'soa') then
    raise exception 'That module cannot be given per person.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.tab_grants (tenant_id, user_id, tab, granted, can_edit, updated_by) values (v_ten, p_user, p_tab, p_view, case when p_view then p_edit else false end, v_me)
  on conflict (tenant_id, user_id, tab) do update set granted = excluded.granted, can_edit = excluded.can_edit, updated_by = excluded.updated_by, updated_at = now();
end $$;
revoke all on function public.set_tab_access(uuid, text, boolean, boolean) from public, anon;
grant execute on function public.set_tab_access(uuid, text, boolean, boolean) to authenticated;

-- A person's effective ticks, for the employee page (Admin only).
create or replace function public.person_access(p_user uuid) returns table (tab text, can_view boolean, can_edit boolean, view_set boolean, edit_set boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text; t text; g public.tab_grants%rowtype; v boolean; e boolean; fv boolean; fe boolean;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can see access.' using errcode = 'insufficient_privilege'; end if;
  select m.role into v_role from public.memberships m where m.user_id = p_user and m.tenant_id = v_ten;
  if v_role is null then return; end if;
  -- freight first: Containers and Rates follow it
  select coalesce(x.granted, public.tab_default(v_role, 'freight')), coalesce(x.can_edit, public.tab_edit_default(v_role, 'freight'))
    into fv, fe from (select 1) d left join public.tab_grants x on x.tenant_id = v_ten and x.user_id = p_user and x.tab = 'freight';
  fe := fv and (v_role = 'admin' or fe);
  foreach t in array array['freight', 'containers', 'documents', 'accounts', 'rates', 'customers', 'rks_agents', 'lifecycle', 'tracker', 'soa'] loop
    g := null;
    select * into g from public.tab_grants x where x.tenant_id = v_ten and x.user_id = p_user and x.tab = t;
    if v_role = 'admin' then v := true; e := true;
    elsif t = 'soa' then v := false; e := false;   -- SOA is Admin only (it shows buy and rebate)
    else
      v := coalesce(g.granted, case when t in ('containers', 'rates') then fv else public.tab_default(v_role, t) end);
      e := v and coalesce(g.can_edit, case when t in ('containers', 'rates') then fe else public.tab_edit_default(v_role, t) end);
    end if;
    tab := t; can_view := v; can_edit := e; view_set := g.granted is not null; edit_set := g.can_edit is not null;
    return next;
  end loop;
end $$;
revoke all on function public.person_access(uuid) from public, anon;
grant execute on function public.person_access(uuid) to authenticated;

-- 1b. View: the two new modules get their own row checks (defaults follow Bookings, so nobody loses anything today).
drop policy if exists "rks tab containers" on public.ff_containers;
create policy "rks tab containers" on public.ff_containers as restrictive for select to public
  using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('containers')));
drop policy if exists "rks tab container marks" on public.ff_container_activity_marks;
create policy "rks tab container marks" on public.ff_container_activity_marks as restrictive for select to public
  using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('containers')));
drop policy if exists "rks tab rates" on public.ff_rate_lines;
create policy "rks tab rates" on public.ff_rate_lines as restrictive for select to public
  using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('rates')));

-- 1c. Edit: one guard, attached per table with the module it belongs to. TG_ARGV[0] = module for update/delete,
--     TG_ARGV[1] (optional) = another module whose Edit also allows an INSERT (a new customer or agent picked from a booking).
create or replace function public.guard_tab_edit() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_row jsonb := to_jsonb(coalesce(new, old)); v_ten uuid; v_tab text := tg_argv[0]; v_alt text := case when tg_nargs > 1 then tg_argv[1] else null end;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  if coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.container_totals', true), '') = '1'
     or coalesce(current_setting('app.key_change', true), '') = '1' or coalesce(current_setting('app.master_change_apply', true), '') = '1' then
    return coalesce(new, old);
  end if;
  v_ten := coalesce(nullif(v_row ->> 'tenant_id', '')::uuid, public.auth_tenant_id());
  if not public.is_rks_tenant(v_ten) then return coalesce(new, old); end if;
  if public.has_tab_edit(v_tab) then return coalesce(new, old); end if;
  if tg_op = 'INSERT' and v_alt is not null and public.has_tab_edit(v_alt) then return new; end if;
  raise exception 'You can see % but not change it. Ask an Admin for Edit access.',
    case v_tab when 'freight' then 'Bookings' when 'containers' then 'Containers' when 'documents' then 'Documents' when 'accounts' then 'Invoicing'
               when 'rates' then 'Rates' when 'customers' then 'Customers' when 'rks_agents' then 'Agents' when 'lifecycle' then 'the Lifecycle' else v_tab end
    using errcode = 'insufficient_privilege';
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('ff_shipments', 'freight', null), ('ff_containers', 'containers', null), ('ff_container_activity_marks', 'containers', null),
    ('ff_doc_files', 'documents', null), ('ff_documents', 'documents', null), ('ff_doc_drafts', 'documents', null),
    ('invoices', 'accounts', null), ('invoice_lines', 'accounts', null),
    ('ff_rate_lines', 'rates', null), ('ff_rate_costs', 'rates', null),
    ('parties', 'customers', 'freight'), ('agents', 'rks_agents', 'freight'),
    ('ff_lifecycle_ticks', 'lifecycle', null)
  ) v(tbl, tab, alt) loop
    execute format('drop trigger if exists a0_guard_tab_edit on public.%I', r.tbl);
    if r.alt is null then
      execute format('create trigger a0_guard_tab_edit before insert or update or delete on public.%I for each row execute function public.guard_tab_edit(%L)', r.tbl, r.tab);
    else
      execute format('create trigger a0_guard_tab_edit before insert or update or delete on public.%I for each row execute function public.guard_tab_edit(%L, %L)', r.tbl, r.tab, r.alt);
    end if;
  end loop;
end $$;

-- 2. KYC needs PAN and Aadhaar ---------------------------------------------------------------------------------------------------------
create or replace function public.kyc_decide(p_user uuid, p_approve boolean, p_reason text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare v_ten uuid := public.auth_tenant_id(); k public.employee_kyc%rowtype; v_me text; v_miss text[] := '{}';
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide a KYC.' using errcode = 'insufficient_privilege'; end if;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = p_user;
  if not found or k.status <> 'Submitted' then raise exception 'There is no submitted KYC for that person.' using errcode = 'no_data_found'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for rejecting.' using errcode = 'restrict_violation'; end if;
  if p_approve and public.is_rks_tenant(v_ten) then
    -- 7 Dec (Phase 30): PAN and Aadhaar are mandatory
    if coalesce(trim(k.pan), '') = '' then v_miss := v_miss || 'PAN number'::text; end if;
    if coalesce(trim(k.aadhaar_last4), '') = '' then v_miss := v_miss || 'Aadhaar number'::text; end if;
    if not exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = 'PAN') then v_miss := v_miss || 'PAN card'::text; end if;
    if not exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = 'AADHAAR') then v_miss := v_miss || 'Aadhaar card'::text; end if;
    if array_length(v_miss, 1) > 0 then
      raise exception 'KYC cannot be approved yet. Missing: %.', array_to_string(v_miss, ', ') using errcode = 'restrict_violation';
    end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.employee_kyc set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = v_me, decided_at = now(), reject_reason = case when p_approve then null else trim(p_reason) end where id = k.id;
  update public.profiles set status = case when p_approve then 'Active' else 'Rejected' end where id = p_user;
end $function$;

-- Phase 30: the employee uploads the PAN card and the Aadhaar card, and both numbers are needed to submit. Those two cards replace the
-- generic "ID proof", which becomes optional. Address proof, photo and signed offer letter stay required as before.
create or replace function public.kyc_add_file(p_slot text, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.kyc_tenant(); k public.employee_kyc%rowtype; v_ver integer;
begin
  if v_ten is null then raise exception 'You are not a member of a company.' using errcode = 'insufficient_privilege'; end if;
  insert into public.employee_kyc (tenant_id, user_id) values (v_ten, auth.uid()) on conflict (tenant_id, user_id) do nothing;
  select * into k from public.employee_kyc where tenant_id = v_ten and user_id = auth.uid();
  if k.status in ('Submitted', 'Approved') then raise exception 'Your KYC is already % and cannot be changed.', lower(k.status) using errcode = 'restrict_violation'; end if;
  if p_slot not in ('PAN', 'AADHAAR', 'ID_PROOF', 'ADDRESS', 'PHOTO', 'OFFER_LETTER') then raise exception 'Unknown document type.' using errcode = 'restrict_violation'; end if;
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
  if coalesce(k.pan, '') = '' or coalesce(k.aadhaar_last4, '') = '' then raise exception 'Save your PAN and Aadhaar numbers first.' using errcode = 'restrict_violation'; end if;
  select string_agg(case s when 'PAN' then 'PAN card' when 'AADHAAR' then 'Aadhaar card' when 'ADDRESS' then 'address proof' when 'PHOTO' then 'photo' else 'signed offer letter' end, ', ')
    into v_missing from unnest(array['PAN', 'AADHAAR', 'ADDRESS', 'PHOTO', 'OFFER_LETTER']) s where not exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot = s);
  if v_missing is not null then raise exception 'Upload these first: %.', v_missing using errcode = 'restrict_violation'; end if;
  update public.employee_kyc set status = 'Submitted', submitted_at = now(), reject_reason = null where id = k.id;
end $fn$;
