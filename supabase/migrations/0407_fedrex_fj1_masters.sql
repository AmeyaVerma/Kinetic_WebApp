-- 0407 Fedrex FJ1: masters for the job order: CHA, shipper and consignee (with address), shipping line, vessel and voyage (ETA, IGM no., IGM date).
-- New cfs_* tables only, tenant scoped, RLS by the cfs ticks (read: job orders, invoices or masters; write: job order edit). Job order gets pointer columns and igm_date.
-- Old free-text values on job orders stay as they are. Nothing of RKS or Kinetic is touched.

create table if not exists public.cfs_parties (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('cha', 'shipper', 'consignee')), name text not null check (btrim(name) <> ''), address text, gstin text, pan text,
  active boolean not null default true, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index if not exists cfs_parties_uq on public.cfs_parties (tenant_id, kind, lower(btrim(name)));
create table if not exists public.cfs_lines (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), name text not null check (btrim(name) <> ''),
  active boolean not null default true, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index if not exists cfs_lines_uq on public.cfs_lines (tenant_id, lower(btrim(name)));
create table if not exists public.cfs_vessels (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), name text not null check (btrim(name) <> ''),
  active boolean not null default true, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index if not exists cfs_vessels_uq on public.cfs_vessels (tenant_id, lower(btrim(name)));
create table if not exists public.cfs_voyages (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), vessel_id uuid not null references public.cfs_vessels(id),
  voyage text not null check (btrim(voyage) <> ''), eta date, igm_no text, igm_date date, created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (vessel_id, voyage)
);
create index if not exists cfs_voyages_vessel on public.cfs_voyages (tenant_id, vessel_id);

select public.cfs_wire_any('cfs_parties', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);
select public.cfs_wire_any('cfs_lines', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);
select public.cfs_wire_any('cfs_vessels', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);
select public.cfs_wire_any('cfs_voyages', 'cfs.jo.use', array['cfs.jo.view', 'cfs.invoices.view', 'cfs.masters.view']);

alter table public.cfs_job_orders
  add column if not exists igm_date date,
  add column if not exists cha_id uuid references public.cfs_parties(id), add column if not exists shipper_id uuid references public.cfs_parties(id), add column if not exists consignee_id uuid references public.cfs_parties(id),
  add column if not exists line_id uuid references public.cfs_lines(id), add column if not exists vessel_id uuid references public.cfs_vessels(id), add column if not exists voyage_id uuid references public.cfs_voyages(id);

-- shipping lines already in the lists become master rows (the list rows stay)
insert into public.cfs_lines (tenant_id, name)
select tenant_id, name from public.cfs_lookups where kind = 'line' on conflict do nothing;
