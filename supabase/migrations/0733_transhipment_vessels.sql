-- 0733 (12 Dec, Siddharth 7): transhipment vessel(s) on a booking. The booking keeps its main vessel, voyage, POL ETA/ETD and POD ETA;
-- each transhipment adds one row: vessel, voyage, transhipment port, ETA and ETD at that port. Any number of rows, in order.
-- Same read / write rules as the booking's other rows (ff_legs): own company only, Bookings view to read, Bookings edit to write. Every change is audited.
create table if not exists public.ff_tranship_vessels (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  seq integer not null default 1,
  vessel_name text not null check (length(btrim(vessel_name)) between 1 and 120),
  voyage text check (voyage is null or length(voyage) <= 40),
  port_name text check (port_name is null or length(port_name) <= 120),
  port_id uuid,
  eta date,
  etd date,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (eta is null or etd is null or etd >= eta)
);
create index if not exists ff_tranship_vessels_ff_idx on public.ff_tranship_vessels (ff_shipment_id, seq);

alter table public.ff_tranship_vessels enable row level security;

drop policy if exists "read ff_tranship_vessels" on public.ff_tranship_vessels;
create policy "read ff_tranship_vessels" on public.ff_tranship_vessels for select to authenticated
  using (tenant_id = (select public.auth_tenant_id())
     and (select public.acc_gate_any(array['rb.overview.view','rb.shipment.view','tracker.page.view','bookings.list.view'], public.can_read_ff())));

drop policy if exists "write ff_tranship_vessels" on public.ff_tranship_vessels;
create policy "write ff_tranship_vessels" on public.ff_tranship_vessels for all to authenticated
  using (tenant_id = (select public.auth_tenant_id())
     and (select public.acc_gate_any(array['rb.shipment.use','bookings.new.use'], public.can_write_ff())))
  with check (tenant_id = (select public.auth_tenant_id())
     and (select public.acc_gate_any(array['rb.shipment.use','bookings.new.use'], public.can_write_ff()))
     and exists (select 1 from public.ff_shipments s where s.id = ff_shipment_id and s.tenant_id = (select public.auth_tenant_id())));

revoke all on public.ff_tranship_vessels from anon, public;
grant select, insert, update, delete on public.ff_tranship_vessels to authenticated;

drop trigger if exists ff_tranship_vessels_audit on public.ff_tranship_vessels;
create trigger ff_tranship_vessels_audit after insert or update or delete on public.ff_tranship_vessels
  for each row execute function public.audit_row_change();
