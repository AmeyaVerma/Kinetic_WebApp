-- 0409 Fedrex FJ4: charge master (Handling, Weighment, Risk recovery, Fuel and congestion surcharge, Examine, Scanning, Storage and the rest), each with SAC 996711 and GST 18%.
-- Weighment, Fuel and congestion surcharge and Risk recovery are flagged mandatory: they go on every sales invoice (enforced in 0410).
-- Tariffs stay versioned (a rate change makes a new version, old invoices keep their rate); the tariff screen can now add a charge from this master to a version.
-- cfs_* only. Nothing of RKS or Kinetic is touched.

create table if not exists public.cfs_charges (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  code text not null, name text not null check (btrim(name) <> ''), sac text not null default '996711', gst_rate numeric not null default 18 check (gst_rate >= 0),
  mandatory boolean not null default false, active boolean not null default true, sort int not null default 100,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), unique (tenant_id, code)
);
select public.cfs_wire_any('cfs_charges', 'cfs.tariffs.use', array['cfs.tariffs.view', 'cfs.invoices.view', 'cfs.bills.view', 'cfs.masters.view']);

do $$
declare t uuid := (select id from public.tenants where name ilike 'fedrex%' limit 1);
begin
  if t is null then return; end if;
  insert into public.cfs_charges (tenant_id, code, name, mandatory, sort) values
    (t, 'handling', 'IMPORT HANDLING & TRANSPORTATION', false, 10),
    (t, 'weighment', 'CONTAINER WEIGHMENT CHARGES', true, 20),
    (t, 'risk_recovery', 'RISK RECOVERY CHARGES', true, 30),
    (t, 'exam_below25', 'CONTAINER EXAMINE CHARGES (UP TO 25%)', false, 40),
    (t, 'exam_above25', 'CONTAINER EXAMINE CHARGES (ABOVE 25%)', false, 41),
    (t, 'scan', 'CONTAINER SCANNING CHARGES', false, 50),
    (t, 'fuel_congestion', 'FUEL & CONGESTION SURCHARGE CHARGES', true, 60),
    (t, 'storage_per_day', 'STORAGE CHARGES', false, 70),
    (t, 'fuel_energy', 'ADDITIONAL FUEL AND ENERGY SURCHARGE', false, 80),
    (t, 'port_congestion', 'ADDITIONAL PORT CONGESTION SURCHARGE', false, 81),
    (t, 'non_dpd_doc', 'NON-DPD DOCUMENTATION CHARGES', false, 90),
    (t, 'haz_extra', 'HAZ EXTRA CHARGES', false, 91),
    (t, 'tank_extra', 'TANK EXTRA CHARGES', false, 92),
    (t, 'empty_dropoff', 'EMPTY CONTAINER DROP-OFF CHARGES', false, 93),
    (t, 'special_buffer', 'SPECIAL DELIVERY: DESTUFF AT BUFFER YARD', false, 94)
  on conflict (tenant_id, code) do nothing;
end $$;
