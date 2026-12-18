-- 0408 Fedrex FJ3 + FJ5: delivery type (Loaded or Destuff) on the job order with a per-container override, and Scan type (NA / D / M) per container.
-- RMS blocks Examine and Examine is one of none / below 25% / above 25%: both rules already exist as check constraints on cfs_containers (0402) and stay.
-- Handling rate by delivery type is worked out on the invoice screen from the tariff line; there is no "Loading" charge any more.
-- cfs_* only. Nothing of RKS or Kinetic is touched.

alter table public.cfs_job_orders add column if not exists delivery_type text;
alter table public.cfs_job_orders drop constraint if exists cfs_jo_delivery_type_chk;
alter table public.cfs_job_orders add constraint cfs_jo_delivery_type_chk check (delivery_type in ('loaded', 'destuff'));

alter table public.cfs_containers add column if not exists delivery_type text, add column if not exists scan_type text not null default 'NA';
alter table public.cfs_containers drop constraint if exists cfs_cont_delivery_type_chk;
alter table public.cfs_containers add constraint cfs_cont_delivery_type_chk check (delivery_type in ('loaded', 'destuff'));
alter table public.cfs_containers drop constraint if exists cfs_cont_scan_type_chk;
alter table public.cfs_containers add constraint cfs_cont_scan_type_chk check (scan_type in ('NA', 'D', 'M'));
-- boxes already marked "scanning" before this change become D scan (the type was not recorded then)
update public.cfs_containers set scan_type = 'D' where scanning and scan_type = 'NA';

-- the old on/off flag follows the type, so reports that still read "scanning" stay right
create or replace function public.cfs_container_scan_sync() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'UPDATE' and new.scanning is distinct from old.scanning and new.scan_type is not distinct from old.scan_type then
    new.scan_type := case when new.scanning then 'D' else 'NA' end;
  end if;
  new.scanning := new.scan_type <> 'NA';
  return new;
end $$;
drop trigger if exists cfs_container_scan_sync on public.cfs_containers;
create trigger cfs_container_scan_sync before insert or update on public.cfs_containers for each row execute function public.cfs_container_scan_sync();
