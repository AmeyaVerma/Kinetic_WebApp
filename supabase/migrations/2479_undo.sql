-- Undo 2479: puts back what the backfill changed, from the _sync2479_* tables, then drops them.
begin;
select set_config('app.kl_box_sync', '1', true);
select set_config('app.kl_voyage_push', '1', true);
select set_config('app.master_change_apply', '1', true);

delete from public.booking_containers where id in (select id from public._sync2479_box_rows);

update public.bookings b set voyage_id = k.voyage_id, vessel_id = k.vessel_id, vessel_name = k.vessel_name, voyage_no = k.voyage_no,
       etd = k.etd, eta = k.eta, container_nos = k.container_nos, container_details = k.container_details
  from public._sync2479_bookings k where k.id = b.id;

-- vessels and voyages that the backfill added (no booking or freight job points at them any more)
delete from public.vessel_voyages v
 where v.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and v.id not in (select id from public._sync2479_voyages_before)
   and not exists (select 1 from public.bookings b where b.voyage_id = v.id)
   and not exists (select 1 from public.ff_shipments s where s.voyage_id = v.id);
delete from public.vessels v
 where v.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and v.id not in (select id from public._sync2479_vessels_before)
   and not exists (select 1 from public.vessel_voyages x where x.vessel_id = v.id)
   and not exists (select 1 from public.ff_shipments s where s.vessel_id = v.id);

-- fleet: each column back to its saved value (the pair trigger is switched off for this)
alter table public.containers disable trigger ab_kl_container_pairs;
update public.containers c set port = k.port, current_port = k.current_port, depot = k.depot, current_depot_id = k.current_depot_id,
       status = k.status, fleet_status = k.fleet_status, current_booking_id = k.current_booking_id
  from public._sync2479_containers k where k.id = c.id;
alter table public.containers enable trigger ab_kl_container_pairs;

update public.agents a set party_id = k.party_id from public._sync2479_agents k where k.id = a.id;
delete from public.parties p where p.id in (select id from public._sync2479_parties_added)
   and not exists (select 1 from public.agents a where a.party_id = p.id)
   and not exists (select 1 from public.invoices i where i.party_id = p.id);

do $$ declare r record; begin
  perform set_config('app.keydate_tick_sync', '1', true); perform set_config('app.key_change', '1', true); perform set_config('app.lifecycle_apply', '1', true);
  for r in select * from public._sync2479_keydates loop
    execute format('update public.ff_shipments set %I = null where id = $1', r.col) using r.ff_shipment_id;
  end loop;
end $$;
drop table public._sync2479_keydates;
drop table public._sync2479_containers, public._sync2479_bookings, public._sync2479_vessels_before, public._sync2479_voyages_before,
           public._sync2479_box_rows, public._sync2479_agents, public._sync2479_parties_added;
commit;
