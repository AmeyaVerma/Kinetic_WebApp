do $$begin create role authenticated; exception when others then null; end$$;
create table vessels (id uuid primary key default gen_random_uuid(), tenant_id uuid, name text, created_at timestamptz default now());
create table vessel_voyages (id uuid primary key default gen_random_uuid(), tenant_id uuid, vessel_id uuid, voyage text, eta date, etd date, igm_no text, igm_date date, terminal text, created_at timestamptz default clock_timestamp(), pol text, pod text, pol_eta date, pol_etd date, pod_eta date, pending_by uuid, pol_port_id uuid, pod_port_id uuid);
create table bookings (id uuid primary key default gen_random_uuid(), tenant_id uuid, booking_ref text, booking_party_name text, vessel_id text, vessel_name text, voyage_no text, pol text, pod text, etd timestamptz, eta timestamptz, terminal text,
 planned_gate_open timestamptz, planned_gate_close timestamptz, planned_si_cutoff timestamptz, planned_vgm_cutoff timestamptz, planned_cy_cutoff timestamptz,
 cancelled boolean default false, voided boolean default false, workflow_status text, vessel_legs jsonb, voyage_id uuid);
create function kl_booking_voyage_sync() returns trigger language plpgsql as $$begin return new; end$$;
create function kl_booking_voyage_push() returns trigger language plpgsql as $$begin return null; end$$;
create function kl_voyage_to_bookings() returns trigger language plpgsql as $$begin return null; end$$;
create trigger ab_kl_booking_voyage_sync before insert or update on bookings for each row execute function kl_booking_voyage_sync();
create trigger zz_kl_booking_voyage_push after insert or update on bookings for each row execute function kl_booking_voyage_push();
create trigger zz_kl_voyage_to_bookings after update on vessel_voyages for each row execute function kl_voyage_to_bookings();
