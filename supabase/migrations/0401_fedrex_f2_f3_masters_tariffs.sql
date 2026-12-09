-- 0401  Fedrex F2 masters + F3 tariffs. New tables only (cfs_ prefix, tenant scoped, RLS by cfs_ok). Touches nothing of RKS or Kinetic.
-- Masters are read-only in the app except through the "refresh from Zoho" stub, which only writes a cfs_sync_log row. Data is loaded by scripts/fedrex-import-masters.mjs from the CSV exports.

-- wire a table whose READ may come from several ticks (e.g. customers are needed by job orders, tariffs and invoices); WRITE from one tick.
create or replace function public.cfs_wire_any(p_table text, p_write_key text, p_read_keys text[]) returns void
language plpgsql security definer set search_path to 'public' as $$
declare cond text := (select string_agg(format('public.cfs_ok(tenant_id, %L)', k), ' or ') from unnest(p_read_keys) k);
begin
  perform public.cfs_wire(p_table, replace(p_write_key, '.use', ''));
  execute format('drop policy if exists "cfs read" on public.%I', p_table);
  execute format('create policy "cfs read" on public.%I for select to authenticated using (%s)', p_table, cond);
end $$;
revoke all on function public.cfs_wire_any(text, text, text[]) from public, anon, authenticated;

create table if not exists public.cfs_items (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  zoho_id text not null, name text not null, sac text, gst_rate numeric, rate numeric, description text, status text not null default 'Active', synced_at timestamptz,
  unique (tenant_id, zoho_id)
);
create table if not exists public.cfs_vendors (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  zoho_id text not null, name text not null, gstin text, tds_name text, tds_pct numeric, tds_section text, city text, state text, email text, phone text, msme_no text, status text not null default 'Active',
  unique (tenant_id, zoho_id)
);
create table if not exists public.cfs_customers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  zoho_id text not null, name text not null, legal_name text, gstin text, pan text, address text, city text, state text, pincode text, email text, phone text, payment_terms int, status text not null default 'Active',
  unique (tenant_id, zoho_id)
);
create index if not exists cfs_customers_name on public.cfs_customers (tenant_id, lower(name));
create table if not exists public.cfs_lookups (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('line', 'size', 'ctype', 'cargo', 'delivery', 'cha')), name text not null, code text, sort int not null default 0, active boolean not null default true,
  unique (tenant_id, kind, name)
);
create table if not exists public.cfs_sync_log (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  entity text not null, action text not null, detail text, added int not null default 0, changed int not null default 0, failed int not null default 0,
  by_user uuid default auth.uid(), by_name text, at timestamptz not null default now()
);

create table if not exists public.cfs_tariffs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  customer_id uuid references public.cfs_customers(id), customer_name text not null, partner_code text not null, name text not null,
  version int not null default 1, start_date date not null default current_date, free_days int, status text not null default 'active' check (status in ('active', 'old')),
  source text, notes text, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index if not exists cfs_tariffs_cust on public.cfs_tariffs (tenant_id, partner_code, lower(customer_name), start_date desc);
create table if not exists public.cfs_tariff_lines (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), tariff_id uuid not null references public.cfs_tariffs(id),
  cargo_type text not null default 'General', delivery text not null default 'Factory destuff', jo_type text not null default 'Any' check (jo_type in ('DPD', 'Non-DPD', 'Enbloc', 'Any')),
  size text not null, item_name text not null default 'Import handling and transportation', rate numeric, free_days int, note text
);
create table if not exists public.cfs_tariff_addons (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), tariff_id uuid not null references public.cfs_tariffs(id),
  code text not null, label text not null, size text, unit text, rate numeric, multiplier numeric, note text
);

select public.cfs_wire_any('cfs_items', 'cfs.masters.use', array['cfs.masters.view', 'cfs.invoices.view', 'cfs.bills.view', 'cfs.tariffs.view']);
select public.cfs_wire_any('cfs_vendors', 'cfs.masters.use', array['cfs.masters.view', 'cfs.bills.view']);
select public.cfs_wire_any('cfs_customers', 'cfs.masters.use', array['cfs.masters.view', 'cfs.jo.view', 'cfs.invoices.view', 'cfs.tariffs.view']);
select public.cfs_wire_any('cfs_lookups', 'cfs.masters.use', array['cfs.masters.view', 'cfs.jo.view', 'cfs.tariffs.view']);
select public.cfs_wire('cfs_sync_log', 'cfs.masters');
select public.cfs_wire('cfs_tariffs', 'cfs.tariffs');
select public.cfs_wire('cfs_tariff_lines', 'cfs.tariffs');
select public.cfs_wire('cfs_tariff_addons', 'cfs.tariffs');

do $$
declare t uuid := (select id from public.tenants where name ilike 'fedrex%' limit 1);
begin
  insert into public.cfs_lookups (tenant_id, kind, name, code, sort)
  select t, v.kind, v.name, v.code, v.sort from (values
    ('size','20GP','20',1),('size','40GP','40',2),('size','40HC','40',3),('size','45HC','45',4),('size','20RF','20',5),('size','40RF','40',6),('size','20OT','20',7),('size','40OT','40',8),('size','20FR','20',9),('size','40FR','40',10),('size','20TK','20',11),
    ('ctype','GP',null,1),('ctype','HC',null,2),('ctype','RF',null,3),('ctype','OT',null,4),('ctype','FR',null,5),('ctype','TK',null,6),
    ('cargo','General',null,1),('cargo','HAZ',null,2),('cargo','Tank',null,3),('cargo','Reefer',null,4),('cargo','ODC',null,5),
    ('delivery','Factory destuff',null,1),('delivery','Dock destuff',null,2),
    ('line','Muskan Container Line',null,1),('line','Vinayak Shipping Services',null,2),('line','Pushkar Shipping',null,3),('line','Vardhaman Shipping',null,4)
  ) v(kind, name, code, sort) on conflict do nothing;
end $$;
