-- 0267 (R1, 8 Dec 2026): access control, server side. Spec sections 12 and 18.1.
--  A. A user with no company membership gets no company (the old fallback to the home company is for customer and agent logins only).
--  B. Sensitive items: a View and an Edit tick per person and per role, with defaults, below the existing module ticks (tab_grants stays).
--  C. Settings lock-down: invoice identity (address, LUT, bank, account, IFSC, terms) and the Zoho connection are Admin-only data;
--     agent agreement and detention slab rates are Admin-only; printing reads the identity through a server function.
--  D. Company access per user: every company listed on the chooser, locked where there is no membership; an Admin of a company
--     gives or removes access to it with set_company_access().
-- Nothing here changes a row of live data except new empty tables. Real Admins keep full access (checked in the proof file).
begin;

-- A. auth_tenant_id ---------------------------------------------------------------------------------------------------------------
create or replace function public.auth_tenant_id() returns uuid
language sql stable security definer set search_path to 'public' as $function$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') and not public.data_use_pending(auth.uid()) then
      coalesce(
        (select p.active_tenant_id from public.profiles p where p.id = auth.uid()
          and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
        (select m.tenant_id from public.memberships m where m.user_id = auth.uid() order by m.created_at limit 1),
        -- R1c: only customer and agent logins (which have no membership rows) fall back to their home company
        (select p.tenant_id from public.profiles p where p.id = auth.uid() and p.role in ('customer', 'agent'))
      )
  end
$function$;

-- B. Sensitive items --------------------------------------------------------------------------------------------------------------
-- follows = the module whose View/Edit tick the item follows until someone sets it on its own. admin_locked = no one but an Admin
-- until the feature that reads it is built (SOA arrives in R3).
create or replace function public.sensitive_items() returns table (item text, module text, label text, follows text, admin_locked boolean)
language sql immutable as $$
  select * from (values
    ('rates_agent', 'Bookings > Rates', 'Agent sell, buy, rebate', null::text, false),
    ('rates_profit', 'Bookings > Rates', 'Profit figures', null, false),
    ('rates_customer', 'Bookings > Rates', 'Customer-facing rate lines and other Rates content', 'rates', false),
    ('lifecycle_invoice_steps', 'Bookings > Lifecycle', 'Invoice steps (import 19 to 23, export 16 to 20)', 'accounts', false),
    ('invoicing_amounts', 'Invoicing', 'Invoice amounts, payment proof, UTR', 'accounts', false),
    ('agents_agreement', 'Agents', 'Agreement & charges, detention slab rates', null, false),
    ('agents_soa', 'Agents', 'SOA tab', null, true),
    ('settings_invoice_identity', 'Settings', 'Invoice identity (address, LUT, bank, account number, IFSC, terms and conditions)', null, false),
    ('settings_zoho', 'Settings', 'Zoho connection (client ID, client secret, grant code)', null, false),
    ('reports_finance', 'Reports', 'Gross profit, Receivables, Overdue, Open exceptions', null, false),
    ('reports_ops', 'Reports', 'Bookings, Shipments & containers', 'reports', false),
    ('print_identity', 'Settings', 'Printing documents with the company address, LUT, terms and bank details', null, false)
  ) v(item, module, label, follows, admin_locked)
$$;

create table if not exists public.sensitive_role_defaults (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  role text not null,
  item text not null,
  can_view boolean not null,
  can_edit boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now(),
  unique (tenant_id, role, item),
  check (can_view or not can_edit)
);
create table if not exists public.sensitive_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  item text not null,
  can_view boolean not null,
  can_edit boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id, item),
  check (can_view or not can_edit)
);
alter table public.sensitive_role_defaults enable row level security;
alter table public.sensitive_grants enable row level security;
revoke all on public.sensitive_role_defaults, public.sensitive_grants from anon, authenticated;
grant select on public.sensitive_role_defaults, public.sensitive_grants to authenticated;
drop policy if exists "admin reads role sensitive defaults" on public.sensitive_role_defaults;
create policy "admin reads role sensitive defaults" on public.sensitive_role_defaults for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
drop policy if exists "own or admin reads sensitive grants" on public.sensitive_grants;
create policy "own or admin reads sensitive grants" on public.sensitive_grants for select
  using (tenant_id = (select public.auth_tenant_id()) and (user_id = (select auth.uid()) or (select public.auth_role()) = 'admin'));
-- every change is in the audit trail: who changed whose permission, from what, to what
drop trigger if exists sensitive_role_defaults_audit on public.sensitive_role_defaults;
create trigger sensitive_role_defaults_audit after insert or update or delete on public.sensitive_role_defaults for each row execute function public.audit_row_change();
drop trigger if exists sensitive_grants_audit on public.sensitive_grants;
create trigger sensitive_grants_audit after insert or update or delete on public.sensitive_grants for each row execute function public.audit_row_change();

-- A module tick for any person (same rules as has_tab / has_tab_edit, for a person other than the caller)
create or replace function public.tab_effective(p_ten uuid, p_user uuid, p_role text, p_tab text, p_edit boolean) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare g public.tab_grants%rowtype; v boolean; e boolean;
begin
  if p_role is null then return false; end if;
  if p_role = 'admin' then return true; end if;
  if not public.is_rks_tenant(p_ten) then return true; end if;
  if p_tab in ('approvals', 'reports', 'master', 'users') then return false; end if;
  select * into g from public.tab_grants where tenant_id = p_ten and user_id = p_user and tab = p_tab;
  if found then
    v := g.granted; e := v and coalesce(g.can_edit, public.tab_edit_default(p_role, p_tab));
  elsif p_tab in ('containers', 'rates') then
    return public.tab_effective(p_ten, p_user, p_role, 'freight', p_edit);
  else
    v := public.tab_default(p_role, p_tab); e := v and public.tab_edit_default(p_role, p_tab);
  end if;
  return case when p_edit then e else v end;
end $$;

-- The one rule for a sensitive item: person's own tick, else the role's tick, else the item's default. Edit needs View.
create or replace function public.sensitive_effective(p_ten uuid, p_user uuid, p_role text, p_item text, p_edit boolean) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare it record; g record;
begin
  if p_role is null then return false; end if;
  if p_role = 'admin' then return true; end if;
  if p_role in ('customer', 'agent') then return false; end if;
  select * into it from public.sensitive_items() i where i.item = p_item;
  if not found or it.admin_locked then return false; end if;
  select can_view, can_edit into g from public.sensitive_grants where tenant_id = p_ten and user_id = p_user and item = p_item;
  if found then return case when p_edit then g.can_view and g.can_edit else g.can_view end; end if;
  select can_view, can_edit into g from public.sensitive_role_defaults where tenant_id = p_ten and role = p_role and item = p_item;
  if found then return case when p_edit then g.can_view and g.can_edit else g.can_view end; end if;
  if it.follows is not null then return public.tab_effective(p_ten, p_user, p_role, it.follows, p_edit); end if;
  return p_item = 'print_identity' and p_role = 'finance';
end $$;

-- What a policy or function asks about the signed-in person. Takes effect on the very next request: nothing is cached.
create or replace function public.has_sensitive(p_item text, p_edit boolean default false) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return false; end if;
  return public.sensitive_effective(public.auth_tenant_id(), auth.uid(), public.auth_role(), p_item, p_edit);
end $$;

-- Admin: set one person's tick (View and Edit), or put it back to the role default.
create or replace function public.set_sensitive_access(p_user uuid, p_item text, p_view boolean, p_edit boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; v_locked boolean;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.memberships where user_id = p_user and tenant_id = v_ten) then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  select admin_locked into v_locked from public.sensitive_items() i where i.item = p_item;
  if v_locked is null then raise exception 'Unknown item.' using errcode = 'restrict_violation'; end if;
  if v_locked then raise exception 'This item stays Admin only until its feature is built.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.sensitive_grants (tenant_id, user_id, item, can_view, can_edit, updated_by) values (v_ten, p_user, p_item, p_view, p_view and p_edit, v_me)
  on conflict (tenant_id, user_id, item) do update set can_view = excluded.can_view, can_edit = excluded.can_edit, updated_by = excluded.updated_by, updated_at = now();
end $$;
create or replace function public.clear_sensitive_access(p_user uuid, p_item text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  delete from public.sensitive_grants where tenant_id = public.auth_tenant_id() and user_id = p_user and item = p_item;
end $$;
create or replace function public.set_sensitive_role_default(p_role text, p_item text, p_view boolean, p_edit boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; v_locked boolean;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  if p_role not in ('ops', 'finance', 'sales', 'mnr', 'hr', 'documentation', 'management') then raise exception 'Admin always has access. Choose another role.' using errcode = 'restrict_violation'; end if;
  select admin_locked into v_locked from public.sensitive_items() i where i.item = p_item;
  if v_locked is null then raise exception 'Unknown item.' using errcode = 'restrict_violation'; end if;
  if v_locked then raise exception 'This item stays Admin only until its feature is built.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.sensitive_role_defaults (tenant_id, role, item, can_view, can_edit, updated_by) values (v_ten, p_role, p_item, p_view, p_view and p_edit, v_me)
  on conflict (tenant_id, role, item) do update set can_view = excluded.can_view, can_edit = excluded.can_edit, updated_by = excluded.updated_by, updated_at = now();
end $$;
create or replace function public.clear_sensitive_role_default(p_role text, p_item text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  delete from public.sensitive_role_defaults where tenant_id = public.auth_tenant_id() and role = p_role and item = p_item;
end $$;

-- Admin: the table for one person / one role, and the caller's own ticks (the screens use it only to hide menus; the server decides).
create or replace function public.person_sensitive(p_user uuid) returns table (item text, module text, label text, locked boolean, can_view boolean, can_edit boolean, view_set boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can see access.' using errcode = 'insufficient_privilege'; end if;
  select m.role into v_role from public.memberships m where m.user_id = p_user and m.tenant_id = v_ten;
  if v_role is null then return; end if;
  return query select i.item, i.module, i.label, i.admin_locked,
      public.sensitive_effective(v_ten, p_user, v_role, i.item, false), public.sensitive_effective(v_ten, p_user, v_role, i.item, true),
      exists (select 1 from public.sensitive_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.item = i.item)
    from public.sensitive_items() i;
end $$;
create or replace function public.role_sensitive(p_role text) returns table (item text, module text, label text, locked boolean, can_view boolean, can_edit boolean, is_set boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can see access.' using errcode = 'insufficient_privilege'; end if;
  return query select i.item, i.module, i.label, i.admin_locked,
      public.sensitive_effective(v_ten, '00000000-0000-0000-0000-000000000000'::uuid, p_role, i.item, false), public.sensitive_effective(v_ten, '00000000-0000-0000-0000-000000000000'::uuid, p_role, i.item, true),
      exists (select 1 from public.sensitive_role_defaults d where d.tenant_id = v_ten and d.role = p_role and d.item = i.item)
    from public.sensitive_items() i;
end $$;
create or replace function public.my_sensitive() returns table (item text, can_view boolean, can_edit boolean)
language sql stable security definer set search_path to 'public' as $$
  select i.item, public.has_sensitive(i.item, false), public.has_sensitive(i.item, true) from public.sensitive_items() i where auth.uid() is not null
$$;

-- C. Settings lock-down -----------------------------------------------------------------------------------------------------------
-- C1. Rates: agent sell/buy/rebate rows (ff_rate_costs) follow the item, not just the Admin role.
drop policy if exists "admin only rate costs" on public.ff_rate_costs;
create policy "rate costs read" on public.ff_rate_costs for select using (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('rates_agent')));
create policy "rate costs write" on public.ff_rate_costs for all using (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('rates_agent', true)))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('rates_agent', true)));
drop policy if exists "admin only rate audit" on public.ff_rate_audit;
create policy "rate audit read" on public.ff_rate_audit for select using (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('rates_agent')));

-- C2. Agents: agreement & charges, their history and the detention slab rates (RKS)
create policy "rks sensitive agreement" on public.agent_agreed_charges as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_sensitive('agents_agreement')));
create policy "rks sensitive charge history" on public.agent_charge_history as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_sensitive('agents_agreement')));
create policy "rks sensitive detention slabs" on public.line_detention_slabs as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_sensitive('agents_agreement')));

-- C3. Zoho connection (both companies): Admin only, by item
drop policy if exists "read zoho_connections" on public.zoho_connections;
create policy "read zoho_connections" on public.zoho_connections for select using (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('settings_zoho')));
drop policy if exists "read zoho_mappings" on public.zoho_mappings;
create policy "read zoho_mappings" on public.zoho_mappings for select using (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('settings_zoho')));

-- C4. Invoice identity: the six columns are no longer readable by table access. An Admin reads them through admin_invoice_identity();
--     printing reads them through print_identity(), which hands them only to people who hold the print_identity item.
do $$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'company_settings'
     and column_name not in ('invoice_address', 'lut_number', 'invoice_terms', 'bank_name', 'bank_account', 'bank_ifsc');
  execute 'revoke select on public.company_settings from anon, authenticated';
  execute format('grant select (%s) on public.company_settings to authenticated', v_cols);
end $$;

create or replace function public.admin_invoice_identity() returns table (invoice_address text, lut_number text, invoice_terms text[], bank_name text, bank_account text, bank_ifsc text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_sensitive('settings_invoice_identity') then raise exception 'Only an Admin can open the invoice identity.' using errcode = 'insufficient_privilege'; end if;
  return query select c.invoice_address, c.lut_number, c.invoice_terms, c.bank_name, c.bank_account, c.bank_ifsc from public.company_settings c where c.tenant_id = public.auth_tenant_id() limit 1;
end $$;
create or replace function public.print_identity() returns table (invoice_address text, lut_number text, invoice_terms text[], bank_name text, bank_account text, bank_ifsc text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_sensitive('print_identity') then
    return query select null::text, null::text, null::text[], null::text, null::text, null::text;  -- documents print without these lines
    return;
  end if;
  return query select c.invoice_address, c.lut_number, c.invoice_terms, c.bank_name, c.bank_account, c.bank_ifsc from public.company_settings c where c.tenant_id = public.auth_tenant_id() limit 1;
end $$;

-- the change log of identity fields shows old and new bank details: only for those who may see the identity
create policy "identity changes sensitive fields" on public.identity_changes as restrictive for select
  using (field not in ('bank_name', 'bank_account', 'bank_ifsc', 'lut_number', 'invoice_address', 'invoice_terms') or (select public.has_sensitive('settings_invoice_identity')));

-- D. Company access --------------------------------------------------------------------------------------------------------------
-- Every company, for the chooser. Only names: whether the caller can open it, and as what.
create or replace function public.chooser_companies() returns table (id uuid, name text, has_access boolean, role text)
language sql stable security definer set search_path to 'public' as $$
  select t.id, t.name, m.user_id is not null, m.role
    from public.tenants t
    left join public.memberships m on m.tenant_id = t.id and m.user_id = auth.uid()
   where exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'Active')
   order by t.created_at
$$;

-- An Admin of a company gives or removes a person's access to it (role = null removes). The last Admin and one's own Admin access are kept
-- by the existing guards on memberships; every change is in the audit trail (memberships_audit).
create or replace function public.set_company_access(p_user uuid, p_tenant uuid, p_role text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_target text;
begin
  if not exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = p_tenant and m.role = 'admin')
     or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'Active') then
    raise exception 'Only an Admin of that company can change who can open it.' using errcode = 'insufficient_privilege';
  end if;
  select role into v_target from public.profiles where id = p_user;
  if v_target in ('customer', 'agent') then raise exception 'External logins are managed inside their own records.' using errcode = 'restrict_violation'; end if;
  if p_role is null then
    delete from public.memberships where user_id = p_user and tenant_id = p_tenant;
    delete from public.tab_grants where user_id = p_user and tenant_id = p_tenant;
    delete from public.sensitive_grants where user_id = p_user and tenant_id = p_tenant;
    update public.profiles set active_tenant_id = null where id = p_user and active_tenant_id = p_tenant;   -- moves them out on their next request
    return null;
  end if;
  if p_role not in ('admin', 'ops', 'finance', 'sales', 'mnr', 'hr', 'documentation', 'management') then raise exception 'Choose a role from the list.' using errcode = 'restrict_violation'; end if;
  insert into public.memberships (user_id, tenant_id, role) values (p_user, p_tenant, p_role)
  on conflict (user_id, tenant_id) do update set role = excluded.role;
  return p_role;
end $$;

-- Grants on the new functions: signed-in people only
do $$
declare f text;
begin
  foreach f in array array[
    'sensitive_items()', 'tab_effective(uuid,uuid,text,text,boolean)', 'sensitive_effective(uuid,uuid,text,text,boolean)', 'has_sensitive(text,boolean)',
    'set_sensitive_access(uuid,text,boolean,boolean)', 'clear_sensitive_access(uuid,text)', 'set_sensitive_role_default(text,text,boolean,boolean)', 'clear_sensitive_role_default(text,text)',
    'person_sensitive(uuid)', 'role_sensitive(text)', 'my_sensitive()', 'admin_invoice_identity()', 'print_identity()', 'chooser_companies()', 'set_company_access(uuid,uuid,text)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  -- the two helpers take a person as an argument: only the server-side wrappers above may call them
  revoke execute on function public.tab_effective(uuid, uuid, text, text, boolean) from authenticated;
  revoke execute on function public.sensitive_effective(uuid, uuid, text, text, boolean) from authenticated;
end $$;

commit;
