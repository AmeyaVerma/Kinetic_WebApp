-- 1140 — Final decisions (15 Dec), HBL and MBL reader: the BL check rules ("presets") an Admin edits in Settings > Documents > BL check rules.
-- One row per rule and company. Everyone in the company reads them (the BL check card on the Documents tab applies them);
-- only an Admin adds, changes, switches off or deletes them. Seeded for RKS only with the rules Siddharth named
-- (RKS Global Logistics is the delivery agent on import HBLs, origin agent on export HBLs, consignee / notify / shipper match the booking,
-- container and seal numbers match Container info, HBL and MBL agree). The screen uses the same defaults until this file is applied.
-- kind: party_contains (field must contain value) | matches_booking (field matches the booking) | containers_match | seals_match | hbl_mbl_agree.

create table if not exists public.bl_check_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  label text not null check (length(trim(label)) > 0),
  kind text not null check (kind in ('party_contains', 'matches_booking', 'containers_match', 'seals_match', 'hbl_mbl_agree')),
  applies_to text not null default 'HBL' check (applies_to in ('HBL', 'MBL', 'both')),
  booking_type text not null default 'any' check (booking_type in ('Import', 'Export', 'any')),
  field text check (field is null or field in ('shipper', 'consignee', 'notify_party', 'delivery_agent', 'origin_agent')),
  value text,
  active boolean not null default true,
  sort integer not null default 100,
  updated_by text,
  updated_at timestamptz not null default now(),
  constraint bl_check_rules_field_needed check (kind not in ('party_contains', 'matches_booking') or field is not null),
  constraint bl_check_rules_value_needed check (kind <> 'party_contains' or length(trim(coalesce(value, ''))) > 0)
);
create index if not exists bl_check_rules_tenant on public.bl_check_rules (tenant_id, sort);
alter table public.bl_check_rules enable row level security;
revoke all on public.bl_check_rules from anon;
grant select, insert, update, delete on public.bl_check_rules to authenticated;
drop policy if exists "read bl_check_rules" on public.bl_check_rules;
create policy "read bl_check_rules" on public.bl_check_rules for select to authenticated
  using (tenant_id = public.auth_tenant_id());
drop policy if exists "write bl_check_rules" on public.bl_check_rules;
create policy "write bl_check_rules" on public.bl_check_rules for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin')
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin');

-- seed RKS once (a company that already has rules is left alone)
insert into public.bl_check_rules (tenant_id, label, kind, applies_to, booking_type, field, value, active, sort, updated_by)
select t.id, r.label, r.kind, r.applies_to, r.booking_type, r.field, r.value, r.active, r.sort, 'SQL 1140 seed'
  from public.tenants t
 cross join (values
   ('RKS Global Logistics is the delivery agent on import HBLs', 'party_contains', 'HBL', 'Import', 'delivery_agent', 'RKS GLOBAL', true, 10),
   ('RKS Global Logistics is the origin agent on export HBLs', 'party_contains', 'HBL', 'Export', 'origin_agent', 'RKS GLOBAL', true, 20),
   ('Consignee matches the booking', 'matches_booking', 'HBL', 'any', 'consignee', null, true, 30),
   ('Notify party matches the booking', 'matches_booking', 'HBL', 'any', 'notify_party', null, true, 40),
   ('Shipper matches the booking', 'matches_booking', 'HBL', 'any', 'shipper', null, true, 50),
   ('Container numbers match Container info', 'containers_match', 'both', 'any', null, null, true, 60),
   ('Seal numbers match Container info', 'seals_match', 'both', 'any', null, null, true, 70),
   ('HBL and MBL agree (vessel, ports, containers, seals, packages, weights)', 'hbl_mbl_agree', 'both', 'any', null, null, true, 80),
   ('RKS Global Logistics is the consignee on import MBLs', 'party_contains', 'MBL', 'Import', 'consignee', 'RKS GLOBAL', false, 90)
 ) as r(label, kind, applies_to, booking_type, field, value, active, sort)
 where public.is_rks_tenant(t.id)
   and not exists (select 1 from public.bl_check_rules x where x.tenant_id = t.id);
