-- 0551 (RKS audit G4): per-container extras: tare weight, container status, reefer settings, hazmat class and UN number. WRITTEN AND PROVED, NOT APPLIED to live.
-- Gate-in (gate_in_on), gate-out (port_out_on) and discharge (discharged_on) dates already exist. All columns optional; nothing is backfilled.
alter table public.ff_containers
  add column if not exists tare_kg numeric check (tare_kg is null or tare_kg > 0),
  add column if not exists container_status text check (container_status is null or container_status in ('Available','On hire','Under repair','Returned')),
  add column if not exists reefer_temp_c numeric,
  add column if not exists reefer_humidity_pct numeric check (reefer_humidity_pct is null or (reefer_humidity_pct between 0 and 100)),
  add column if not exists reefer_vent_cbm_h numeric,
  add column if not exists hazmat_class text,
  add column if not exists un_no text check (un_no is null or un_no ~ '^(UN)?\d{4}$');
