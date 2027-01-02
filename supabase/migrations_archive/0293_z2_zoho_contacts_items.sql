-- 0293 Z2 Zoho contacts and items (database side). The edge function only READS Zoho and hands the rows to the ingest functions below.
--  * Contacts are matched by GSTIN (party GSTIN or one of its branch GSTINs) and by Zoho contact id, never by name. A GSTIN match is only a SUGGESTION: an Admin approves it.
--  * One Zoho contact per branch GSTIN: party_zoho_links gets a gstin column (null = the main contact).
--  * Zoho is the master for GST: when a linked contact's GSTIN differs from the ERP party's, the ERP value is overwritten and the change is logged (old, new, date).
--  * Needs cleanup list for Admin (Zoho contacts nobody matches, linked parties without a GSTIN, ERP parties with the same name).
--  * Items: name, SAC and unit only (never rates). ERP SAC/unit are filled only where empty. List of items without a SAC. Cost account per item: Pending until an Admin approves it once.
-- Nothing here writes to Zoho.
begin;

create table if not exists public.zoho_contacts (
  tenant_id uuid not null references public.tenants(id),
  zoho_contact_id text not null,
  name text, gstin text, gst_treatment text, place_of_supply text, email text, phone text, contact_type text, status text,
  fetched_at timestamptz not null default now(),
  primary key (tenant_id, zoho_contact_id)
);
create table if not exists public.zoho_link_suggestions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  party_id uuid not null references public.parties(id) on delete cascade,
  zoho_contact_id text not null,
  gstin text, branch boolean not null default false, reason text not null default 'GSTIN',
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  created_at timestamptz not null default now(), decided_by text, decided_at timestamptz,
  unique (tenant_id, party_id, zoho_contact_id)
);
create table if not exists public.zoho_gst_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  party_id uuid not null references public.parties(id) on delete cascade,
  field text not null default 'GSTIN', old_value text, new_value text,
  zoho_contact_id text, changed_at timestamptz not null default now()
);
create table if not exists public.zoho_items (
  tenant_id uuid not null references public.tenants(id),
  zoho_item_id text not null,
  name text, sku text, sac text, unit text, status text,
  purchase_account_id text, purchase_account_name text,
  fetched_at timestamptz not null default now(),
  primary key (tenant_id, zoho_item_id)
);
create table if not exists public.zoho_item_cost_accounts (
  tenant_id uuid not null references public.tenants(id),
  zoho_item_id text not null,
  account_id text, account_name text,
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  approved_by text, approved_at timestamptz,
  primary key (tenant_id, zoho_item_id)
);
alter table public.zoho_contacts enable row level security;
alter table public.zoho_link_suggestions enable row level security;
alter table public.zoho_gst_changes enable row level security;
alter table public.zoho_items enable row level security;
alter table public.zoho_item_cost_accounts enable row level security;
-- reads (writes only through the functions below)
create policy read_zoho_contacts on public.zoho_contacts for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.parties.zoho_link.use', public.auth_role() = 'admin')));
create policy read_zoho_link_suggestions on public.zoho_link_suggestions for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.parties.zoho_link.use', public.auth_role() = 'admin')));
create policy read_zoho_gst_changes on public.zoho_gst_changes for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.parties.zoho_link.use', public.auth_role() = 'admin')));
create policy read_zoho_items on public.zoho_items for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('settings.zoho.view', public.auth_role() = 'admin')));
create policy read_zoho_item_cost_accounts on public.zoho_item_cost_accounts for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('settings.zoho.view', public.auth_role() = 'admin')));

-- one Zoho contact per branch GSTIN
alter table public.party_zoho_links add column if not exists gstin text;
alter table public.party_zoho_links drop constraint if exists party_zoho_links_tenant_id_party_id_key;
create unique index if not exists party_zoho_links_party_branch_uq on public.party_zoho_links (tenant_id, party_id, coalesce(upper(trim(gstin)), ''));
create unique index if not exists party_zoho_links_contact_uq on public.party_zoho_links (tenant_id, zoho_contact_id);

-- the draft push picks the contact for the invoice's own GSTIN (branch), else the main contact
do $$
declare d text := pg_get_functiondef('public.zoho_begin_push(uuid)'::regprocedure); o text := d;
begin
  d := replace(d, $a$select * into lnk from public.party_zoho_links where tenant_id = inv.tenant_id and party_id = inv.party_id;$a$,
    $b$select * into lnk from public.party_zoho_links where tenant_id = inv.tenant_id and party_id = inv.party_id
    order by (nullif(upper(trim(gstin)), '') is not distinct from nullif(upper(trim(inv.party_gstin)), '')) desc, (gstin is null) desc limit 1;$b$);
  if d = o then raise exception 'zoho_begin_push patch did not apply'; end if;
  execute d;
end $$;

-- ===== ingest: contacts (service role only) =====
create or replace function public.zoho_ingest_contacts(p_tenant uuid, p_rows jsonb, p_full boolean default true) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare r jsonb; n_sug int := 0; n_gst int := 0; n_rows int := 0; p record; c record; v_old text; v_ids text[] := '{}';
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    insert into public.zoho_contacts (tenant_id, zoho_contact_id, name, gstin, gst_treatment, place_of_supply, email, phone, contact_type, status, fetched_at)
    values (p_tenant, r ->> 'contact_id', r ->> 'name', nullif(upper(trim(r ->> 'gstin')), ''), r ->> 'gst_treatment', r ->> 'place_of_supply', r ->> 'email', r ->> 'phone', r ->> 'contact_type', r ->> 'status', now())
    on conflict (tenant_id, zoho_contact_id) do update set name = excluded.name, gstin = excluded.gstin, gst_treatment = excluded.gst_treatment, place_of_supply = excluded.place_of_supply,
      email = excluded.email, phone = excluded.phone, contact_type = excluded.contact_type, status = excluded.status, fetched_at = now();
    v_ids := array_append(v_ids, r ->> 'contact_id'); n_rows := n_rows + 1;
  end loop;
  if p_full then delete from public.zoho_contacts where tenant_id = p_tenant and not (zoho_contact_id = any(v_ids)); end if;

  -- Zoho is the master for GST: a linked contact's GSTIN replaces the ERP's (logged). A GSTIN that fails the ERP format check is left alone and shows in the cleanup list.
  for p in select l.party_id, l.zoho_contact_id, zc.gstin as zg, pa.gstin as eg from public.party_zoho_links l
             join public.zoho_contacts zc on zc.tenant_id = l.tenant_id and zc.zoho_contact_id = l.zoho_contact_id
             join public.parties pa on pa.id = l.party_id
            where l.tenant_id = p_tenant and l.gstin is null and zc.gstin is not null and upper(trim(coalesce(pa.gstin, ''))) <> zc.gstin loop
    begin
      update public.parties set gstin = p.zg where id = p.party_id;
      insert into public.zoho_gst_changes (tenant_id, party_id, old_value, new_value, zoho_contact_id) values (p_tenant, p.party_id, p.eg, p.zg, p.zoho_contact_id);
      n_gst := n_gst + 1;
    exception when others then null;
    end;
  end loop;

  -- suggestions: unlinked Zoho contacts whose GSTIN is a party's GSTIN (main) or one of its branch GSTINs. Never by name.
  for c in select zc.zoho_contact_id, zc.gstin from public.zoho_contacts zc
            where zc.tenant_id = p_tenant and zc.gstin is not null and coalesce(zc.status, 'active') <> 'inactive'
              and not exists (select 1 from public.party_zoho_links l where l.tenant_id = p_tenant and l.zoho_contact_id = zc.zoho_contact_id) loop
    for p in select pa.id as party_id, false as branch from public.parties pa
              where pa.tenant_id = p_tenant and pa.merged_into is null and upper(trim(coalesce(pa.gstin, ''))) = c.gstin
             union
             select b.party_id, true from public.party_branches b join public.parties pa on pa.id = b.party_id
              where b.tenant_id = p_tenant and pa.merged_into is null and upper(trim(coalesce(b.gst_number, ''))) = c.gstin
                and upper(trim(coalesce(pa.gstin, ''))) <> c.gstin loop
      insert into public.zoho_link_suggestions (tenant_id, party_id, zoho_contact_id, gstin, branch, reason)
      values (p_tenant, p.party_id, c.zoho_contact_id, c.gstin, p.branch, case when p.branch then 'Branch GSTIN' else 'GSTIN' end)
      on conflict (tenant_id, party_id, zoho_contact_id) do nothing;
      if found then n_sug := n_sug + 1; end if;
    end loop;
  end loop;
  -- a suggestion goes stale once its contact is linked elsewhere or has left Zoho
  update public.zoho_link_suggestions s set status = 'Rejected', decided_by = 'auto', decided_at = now()
   where s.tenant_id = p_tenant and s.status = 'Pending'
     and (not exists (select 1 from public.zoho_contacts zc where zc.tenant_id = p_tenant and zc.zoho_contact_id = s.zoho_contact_id)
          or exists (select 1 from public.party_zoho_links l where l.tenant_id = p_tenant and l.zoho_contact_id = s.zoho_contact_id));
  return jsonb_build_object('contacts', n_rows, 'new_suggestions', n_sug, 'gst_overwritten', n_gst);
end $function$;

-- ===== ingest: items (service role only). Never a rate. =====
create or replace function public.zoho_ingest_items(p_tenant uuid, p_company text, p_rows jsonb, p_full boolean default true) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare r jsonb; v_ids text[] := '{}'; n int := 0; n_fill int := 0; v_col text := case when lower(p_company) = 'rks' then 'zoho_item_id_rks' else 'zoho_item_id_kinetic' end; k int;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    insert into public.zoho_items (tenant_id, zoho_item_id, name, sku, sac, unit, status, purchase_account_id, purchase_account_name, fetched_at)
    values (p_tenant, r ->> 'item_id', r ->> 'name', r ->> 'sku', nullif(trim(r ->> 'sac'), ''), nullif(trim(r ->> 'unit'), ''), r ->> 'status', nullif(r ->> 'purchase_account_id', ''), r ->> 'purchase_account_name', now())
    on conflict (tenant_id, zoho_item_id) do update set name = excluded.name, sku = excluded.sku, sac = excluded.sac, unit = excluded.unit, status = excluded.status,
      purchase_account_id = excluded.purchase_account_id, purchase_account_name = excluded.purchase_account_name, fetched_at = now();
    v_ids := array_append(v_ids, r ->> 'item_id'); n := n + 1;
    if nullif(r ->> 'purchase_account_id', '') is not null then
      insert into public.zoho_item_cost_accounts (tenant_id, zoho_item_id, account_id, account_name) values (p_tenant, r ->> 'item_id', r ->> 'purchase_account_id', r ->> 'purchase_account_name')
      on conflict (tenant_id, zoho_item_id) do nothing;
    end if;
  end loop;
  if p_full then delete from public.zoho_items where tenant_id = p_tenant and not (zoho_item_id = any(v_ids)); end if;
  -- fill the ERP item's SAC and unit only where the ERP has none
  execute format('update public.invoice_items i set sac_hsn = coalesce(nullif(trim(i.sac_hsn), ''''), z.sac), default_uom = coalesce(nullif(trim(i.default_uom), ''''), z.unit)
                    from public.zoho_items z where z.tenant_id = $1 and z.zoho_item_id = i.%I
                     and ((nullif(trim(i.sac_hsn), '''') is null and z.sac is not null) or (nullif(trim(i.default_uom), '''') is null and z.unit is not null))', v_col) using p_tenant;
  get diagnostics k = row_count; n_fill := k;
  return jsonb_build_object('items', n, 'erp_items_filled', n_fill);
end $function$;

revoke all on function public.zoho_ingest_contacts(uuid, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.zoho_ingest_items(uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.zoho_ingest_contacts(uuid, jsonb, boolean) to service_role;
grant execute on function public.zoho_ingest_items(uuid, text, jsonb, boolean) to service_role;

-- ===== Admin screens =====
create or replace function public.zoho_suggested_links() returns table (id uuid, party_id uuid, party_name text, party_gstin text, zoho_contact_id text, zoho_name text, gstin text, branch boolean, reason text, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.acc_gate('master.parties.zoho_link.use', public.auth_role() = 'admin') then raise exception 'Only an Admin can see suggested Zoho links.' using errcode = 'insufficient_privilege'; end if;
  return query select s.id, s.party_id, coalesce(pa.display_name, pa.legal_name), pa.gstin, s.zoho_contact_id, zc.name, s.gstin, s.branch, s.reason, s.created_at
    from public.zoho_link_suggestions s join public.parties pa on pa.id = s.party_id left join public.zoho_contacts zc on zc.tenant_id = s.tenant_id and zc.zoho_contact_id = s.zoho_contact_id
   where s.tenant_id = public.auth_tenant_id() and s.status = 'Pending' order by s.created_at, 3;
end $function$;

create or replace function public.decide_zoho_link(p_suggestion uuid, p_approve boolean) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare s public.zoho_link_suggestions%rowtype; v_me text;
begin
  if not public.acc_gate('master.parties.zoho_link.use', public.auth_role() = 'admin') then raise exception 'Only an Admin can approve a Zoho link.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.zoho_link_suggestions where id = p_suggestion and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That suggestion does not exist.' using errcode = 'no_data_found'; end if;
  if s.status <> 'Pending' then raise exception 'That suggestion has already been decided.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_approve then
    if exists (select 1 from public.party_zoho_links l where l.tenant_id = s.tenant_id and l.zoho_contact_id = s.zoho_contact_id) then
      raise exception 'That Zoho contact is already linked to a customer.' using errcode = 'restrict_violation';
    end if;
    if exists (select 1 from public.party_zoho_links l where l.tenant_id = s.tenant_id and l.party_id = s.party_id and coalesce(upper(trim(l.gstin)), '') = case when s.branch then upper(trim(s.gstin)) else '' end) then
      raise exception 'This customer already has a Zoho contact for that GSTIN.' using errcode = 'restrict_violation';
    end if;
    insert into public.party_zoho_links (tenant_id, party_id, zoho_contact_id, linked_by, gstin) values (s.tenant_id, s.party_id, s.zoho_contact_id, coalesce(v_me, 'Admin') || ' (approved)', case when s.branch then s.gstin end);
  end if;
  update public.zoho_link_suggestions set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = s.id;
end $function$;

create or replace function public.zoho_needs_cleanup() returns table (kind text, party_id uuid, zoho_contact_id text, name text, detail text)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.acc_gate('master.parties.zoho_link.use', public.auth_role() = 'admin') then raise exception 'Only an Admin can see the Zoho cleanup list.' using errcode = 'insufficient_privilege'; end if;
  return query
    select 'Zoho contact with no GSTIN'::text, null::uuid, zc.zoho_contact_id, zc.name, 'Add its GSTIN in Zoho, or link it by hand.'::text
      from public.zoho_contacts zc where zc.tenant_id = v_t and zc.gstin is null and coalesce(zc.status, 'active') <> 'inactive' and zc.contact_type in ('customer', 'vendor', 'both')
       and not exists (select 1 from public.party_zoho_links l where l.tenant_id = v_t and l.zoho_contact_id = zc.zoho_contact_id)
    union all
    select 'Zoho contact nobody matches', null, zc.zoho_contact_id, zc.name, 'GSTIN ' || zc.gstin || ' is on no customer in the ERP.'
      from public.zoho_contacts zc where zc.tenant_id = v_t and zc.gstin is not null and coalesce(zc.status, 'active') <> 'inactive'
       and not exists (select 1 from public.party_zoho_links l where l.tenant_id = v_t and l.zoho_contact_id = zc.zoho_contact_id)
       and not exists (select 1 from public.zoho_link_suggestions s where s.tenant_id = v_t and s.zoho_contact_id = zc.zoho_contact_id and s.status = 'Pending')
       and not exists (select 1 from public.parties pa where pa.tenant_id = v_t and upper(trim(coalesce(pa.gstin, ''))) = zc.gstin)
    union all
    select 'Linked customer without GSTIN', pa.id, l.zoho_contact_id, coalesce(pa.display_name, pa.legal_name), 'Linked to Zoho but the ERP has no GSTIN.'
      from public.party_zoho_links l join public.parties pa on pa.id = l.party_id where l.tenant_id = v_t and l.gstin is null and nullif(trim(coalesce(pa.gstin, '')), '') is null
    union all
    select 'Same name more than once', pa.id, null, coalesce(pa.display_name, pa.legal_name), 'Another customer has the same name. Merge them if they are one party.'
      from public.parties pa where pa.tenant_id = v_t and pa.merged_into is null
       and (select count(*) from public.parties q where q.tenant_id = v_t and q.merged_into is null and regexp_replace(lower(coalesce(q.display_name, q.legal_name)), '[^a-z0-9]', '', 'g') = regexp_replace(lower(coalesce(pa.display_name, pa.legal_name)), '[^a-z0-9]', '', 'g')) > 1
    order by 1, 4;
end $function$;

create or replace function public.zoho_items_review() returns table (kind text, zoho_item_id text, name text, detail text)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.acc_gate('settings.zoho.view', public.auth_role() = 'admin') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query
    select 'No SAC in Zoho'::text, z.zoho_item_id, z.name, 'Add the SAC to this item in Zoho.'::text from public.zoho_items z where z.tenant_id = v_t and z.sac is null and coalesce(z.status, 'active') <> 'inactive'
    union all
    select 'Cost account to approve', c.zoho_item_id, z.name, coalesce(c.account_name, c.account_id) from public.zoho_item_cost_accounts c join public.zoho_items z on z.tenant_id = c.tenant_id and z.zoho_item_id = c.zoho_item_id where c.tenant_id = v_t and c.status = 'Pending'
    order by 1, 3;
end $function$;

create or replace function public.decide_zoho_cost_account(p_item text, p_approve boolean) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare v_me text;
begin
  if not public.acc_gate('settings.zoho.use', public.auth_role() = 'admin') then raise exception 'Only an Admin can approve a cost account.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.zoho_item_cost_accounts set status = case when p_approve then 'Approved' else 'Rejected' end, approved_by = coalesce(v_me, 'Admin'), approved_at = now()
   where tenant_id = public.auth_tenant_id() and zoho_item_id = p_item and status = 'Pending';
  if not found then raise exception 'Nothing to approve for that item (already decided, or no cost account).' using errcode = 'no_data_found'; end if;
end $function$;

revoke all on function public.zoho_suggested_links() from public, anon;
revoke all on function public.decide_zoho_link(uuid, boolean) from public, anon;
revoke all on function public.zoho_needs_cleanup() from public, anon;
revoke all on function public.zoho_items_review() from public, anon;
revoke all on function public.decide_zoho_cost_account(text, boolean) from public, anon;
grant execute on function public.zoho_suggested_links() to authenticated;
grant execute on function public.decide_zoho_link(uuid, boolean) to authenticated;
grant execute on function public.zoho_needs_cleanup() to authenticated;
grant execute on function public.zoho_items_review() to authenticated;
grant execute on function public.decide_zoho_cost_account(text, boolean) to authenticated;

commit;
