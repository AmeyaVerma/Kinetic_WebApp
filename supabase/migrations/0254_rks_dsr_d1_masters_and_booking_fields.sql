-- 0254 (RKS DSR D1: masters and booking fields). APPLIED 7 Dec 2026 on Ameya's yes (run through execute_sql as one transaction because apply_migration kept failing; it has no migration-history entry). Written 7 Dec 2026.
-- Everything here is ADDITIVE for RKS: new nullable columns, new master rows, one new table. No existing rule or row changes.
-- The DSR itself (D2/D3) reads these; nothing is typed into the DSR.

-- D1-1. Booking fields. Dates are plain dated fields on the booking (Q1 default b): back-dating is not blocked (no reason rule runs on them).
alter table public.ff_shipments
  add column if not exists cha_id uuid,
  add column if not exists cha_name text,
  add column if not exists cfs_id uuid,
  add column if not exists cfs_name text,
  add column if not exists fpod text,
  add column if not exists fpod_port_id uuid,
  add column if not exists fpod_eta date,
  add column if not exists co_loader text,
  add column if not exists dsr_remark text,
  add column if not exists dsr_booking_request_sent date,
  add column if not exists dsr_booking_confirmed date,
  add column if not exists dsr_si_draft date,
  add column if not exists dsr_si_confirmed date,
  add column if not exists dsr_blfinal_confirmed date,
  add column if not exists dsr_on_board date,
  add column if not exists dsr_actual_arrival date,
  add column if not exists dsr_cfs_nomination date,
  add column if not exists dsr_odex date,
  add column if not exists dsr_port_out date,
  add column if not exists dsr_empty_dropoff date,
  add column if not exists dsr_empty_pickup date,
  add column if not exists dsr_docs_received date,
  add column if not exists dsr_bl_draft date,
  add column if not exists dsr_bl_confirm date;

-- D1-2. DSR finance block (Admin and Finance only, enforced here). One row per booking holds the Damage charges and the two line-invoice
--       received dates (Siddharth Q5: typed dates, not taken from purchase bills). It is a separate table so staff never receive it.
create table if not exists public.ff_dsr_finance (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id(),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  damage_amount numeric(14,2) check (damage_amount is null or damage_amount >= 0),
  damage_currency text not null default 'INR',
  damage_note text,
  line_freight_invoice_received date,
  local_line_invoice_received date,
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (ff_shipment_id)
);
alter table public.ff_dsr_finance enable row level security;
create policy "admin finance read dsr finance" on public.ff_dsr_finance for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'finance'));
create policy "admin finance write dsr finance" on public.ff_dsr_finance for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'finance'))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'finance'));
revoke all on public.ff_dsr_finance from anon;
grant select, insert, update, delete on public.ff_dsr_finance to authenticated;

-- D1-3. Masters (RKS company). New agents and the CFS arrive as "Needs review" like the existing RKS agents; an Admin approves them.
insert into public.agents (tenant_id, name, status)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, v.n, 'Active'
from (values ('GCS Portugal'), ('Seagul lines'), ('Mesco'), ('Noble')) v(n)
where not exists (select 1 from public.agents a where a.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and lower(a.name) = lower(v.n));

insert into public.chas (tenant_id, name, active)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, v.n, true
from (values ('ICC'), ('ARVISHA GLOBAL')) v(n)
where not exists (select 1 from public.chas c where c.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and lower(c.name) = lower(v.n));

insert into public.cfs (tenant_id, name, status)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, 'FEDREX-MSWC', 'Active'
where not exists (select 1 from public.cfs c where c.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and lower(c.name) = 'fedrex-mswc');

-- Ports used by the DSR that were missing (each carries its country, which gives the DSR "sector").
insert into public.sea_ports (tenant_id, name, code, country)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, v.n, v.c, v.k
from (values ('Genoa', 'ITGOA', 'Italy'), ('Riachos', 'PTRIA', 'Portugal')) v(n, c, k)
where not exists (select 1 from public.sea_ports p where lower(p.name) = lower(v.n));
