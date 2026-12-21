-- 2479 (Siddharth, 21 Dec 2026; RUN ON LIVE 21 Dec 8:45 PM IST on his "Run them"): put the rows that exist today in step, once 2470, 2471 and 2472 are in. LIVE DATA CHANGE: run only on
-- his yes, after 2479_preview.sql. Every row it touches is saved first in a _sync2479_* table, and 2479_undo.sql puts them back.
--
--   A) Kinetic fleet (346 boxes): the old port, depot and status words take the values of the moves (current_port, current_depot_id,
--      fleet_status), which are the newer (fleet sheets of 18 Dec). A box with no move yet keeps its typed port, which fills current_port.
--      A typed depot that is in the depot list gets its link.
--   B) Kinetic NVOCC bookings with a vessel and voyage are linked to the voyage master; a vessel or voyage not in the master is added.
--      Their blank ETD and ETA take the voyage's dates; a booking's own date is never cleared.
--   C) Boxes listed on bookings get their allocation rows. A box that is out now (empty out, full, on the water, discharged) gets an open
--      allocation on the latest booking that lists it, and that booking as its current booking. Every other listing is a released
--      allocation ("history_backfill"), so the old bookings no longer block the box from a new booking.
--   D) Kinetic agents get their party: an existing party of the same name, else a new one with the role Agent.
--   E) RKS and Kinetic freight jobs: a blank Key date takes the date of its ticked lifecycle step (40 on 21 Dec). Where both are set and
--      differ (14), both stay as they are; the next edit of either brings them in sync (2474).
begin;

-- Backups
create table if not exists public._sync2479_containers as
  select id, port, current_port, depot, current_depot_id, status, fleet_status, current_booking_id from public.containers where false;
create table if not exists public._sync2479_bookings as
  select id, voyage_id, vessel_id, vessel_name, voyage_no, etd, eta, container_nos, container_details, version from public.bookings where false;
create table if not exists public._sync2479_vessels_before (id uuid primary key);
create table if not exists public._sync2479_voyages_before (id uuid primary key);
create table if not exists public._sync2479_box_rows (id uuid primary key);
create table if not exists public._sync2479_agents as select id, party_id from public.agents where false;
create table if not exists public._sync2479_parties_added (id uuid primary key);
create table if not exists public._sync2479_keydates (ff_shipment_id uuid, col text, primary key (ff_shipment_id, col));
-- backups are for undo only: no app or API access
alter table public._sync2479_containers enable row level security;
alter table public._sync2479_bookings enable row level security;
alter table public._sync2479_vessels_before enable row level security;
alter table public._sync2479_voyages_before enable row level security;
alter table public._sync2479_box_rows enable row level security;
alter table public._sync2479_agents enable row level security;
alter table public._sync2479_parties_added enable row level security;
alter table public._sync2479_keydates enable row level security;
revoke all on public._sync2479_containers, public._sync2479_bookings, public._sync2479_vessels_before, public._sync2479_voyages_before,
              public._sync2479_box_rows, public._sync2479_agents, public._sync2479_parties_added, public._sync2479_keydates from anon, authenticated;

insert into public._sync2479_containers
  select id, port, current_port, depot, current_depot_id, status, fleet_status, current_booking_id from public.containers
   where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and id not in (select id from public._sync2479_containers);
insert into public._sync2479_bookings
  select id, voyage_id, vessel_id, vessel_name, voyage_no, etd, eta, container_nos, container_details, version from public.bookings
   where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and id not in (select id from public._sync2479_bookings);
insert into public._sync2479_vessels_before select id from public.vessels where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid on conflict do nothing;
insert into public._sync2479_voyages_before select id from public.vessel_voyages where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid on conflict do nothing;
insert into public._sync2479_agents
  select id, party_id from public.agents where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and id not in (select id from public._sync2479_agents);

-- A) Fleet
update public.containers c set port = c.current_port
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and c.current_port is not null and c.port is distinct from c.current_port;
update public.containers c set current_port = c.port
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and c.current_port is null and c.port is not null;
update public.containers c set depot = d.name
  from public.empty_depots d
 where d.id = c.current_depot_id and c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and c.depot is distinct from d.name;
update public.containers c set current_depot_id = (
         select d.id from public.empty_depots d where d.tenant_id = c.tenant_id and upper(btrim(d.name)) = upper(btrim(c.depot)) order by d.created_at limit 1)
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and c.current_depot_id is null and nullif(btrim(coalesce(c.depot, '')), '') is not null;
update public.containers c set status = public.kl_legacy_status(c.fleet_status, c.status)
 where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and c.fleet_status is not null
   and c.status is distinct from public.kl_legacy_status(c.fleet_status, c.status);

-- B) Bookings -> voyage master
update public.bookings b
   set voyage_id = public.kl_voyage_for(b.tenant_id, b.vessel_id, b.vessel_name, b.voyage_no,
                                        (b.etd at time zone 'UTC')::date, (b.eta at time zone 'UTC')::date, b.pol, b.pod)
 where b.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and b.voyage_id is null
   and nullif(btrim(coalesce(b.voyage_no, '')), '') is not null
   and (nullif(btrim(coalesce(b.vessel_name, '')), '') is not null or b.vessel_id is not null)
   and not b.cancelled and not coalesce(b.voided, false);

-- C) Boxes on bookings -> allocation rows (the lists already hold the numbers, so the list push is switched off)
select set_config('app.kl_box_sync', '1', true);
with listed as (
  select b.id as booking_id, b.tenant_id, b.booking_ref, b.created_at, c.id as container_id, c.fleet_status, c.current_booking_id,
         public.kl_size_group(c.size, c.container_type) as size_group,
         row_number() over (partition by c.id order by b.booking_ref desc) as latest
    from public.bookings b
    cross join lateral unnest(b.container_nos) n(no)
    join public.containers c on c.tenant_id = b.tenant_id and upper(c.container_no) = upper(n.no)
   where b.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and not b.cancelled and not coalesce(b.voided, false)
     and not exists (select 1 from public.booking_containers x where x.booking_id = b.id and x.container_id = c.id)
),
live as (
  select l.*, (l.fleet_status in ('empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out')
               and (l.current_booking_id = l.booking_id or (l.current_booking_id is null and l.latest = 1))) as is_live
    from listed l
),
ins as (
  insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, allocated_at, picked_at, released_at, release_reason)
  select tenant_id, booking_id, container_id, size_group, created_at, created_at,
         case when is_live then null else now() end, case when is_live then null else 'history_backfill' end
    from live
  returning id
)
insert into public._sync2479_box_rows select id from ins on conflict do nothing;

update public.containers c set current_booking_id = bc.booking_id
  from public.booking_containers bc
 where bc.container_id = c.id and bc.released_at is null and c.current_booking_id is null
   and c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid
   and c.fleet_status in ('empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out');
select set_config('app.kl_box_sync', '', true);

-- D) Kinetic agents -> parties
do $$
declare a record; v_id uuid;
begin
  for a in select id, name, tenant_id from public.agents
            where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and party_id is null and nullif(btrim(coalesce(name, '')), '') is not null loop
    begin
      v_id := null;
      select id into v_id from public.parties
       where tenant_id = a.tenant_id and merged_into is null and upper(btrim(a.name)) in (upper(btrim(legal_name)), upper(btrim(display_name)))
       order by created_at limit 1;
      if v_id is null then
        insert into public.parties (tenant_id, legal_name, display_name, roles, status)
        values (a.tenant_id, a.name, a.name, array['Agent'], 'Active') returning id into v_id;
        insert into public._sync2479_parties_added values (v_id) on conflict do nothing;
      end if;
      update public.agents set party_id = v_id where id = a.id;
    exception when others then
      raise notice 'Agent % was not linked: %', a.name, sqlerrm;  -- left for the Agents page
    end;
  end loop;
end $$;

-- E) Blank Key dates from ticks (the tick trigger is switched off: the dates are written here directly)
do $$
declare r record;
begin
  perform set_config('app.keydate_tick_sync', '1', true);
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  for r in select s.id, public.ff_keydate_col(s.booking_type, st.code) as col, min(t.done_on) as d
             from public.ff_lifecycle_ticks t
             join public.lifecycle_steps st on st.id = t.step_id
             join public.ff_shipments s on s.id = t.ff_shipment_id and s.deleted_at is null
            where t.unticked_at is null and not coalesce(t.skipped, false) and t.done_on is not null
              and public.ff_keydate_col(s.booking_type, st.code) is not null
            group by 1, 2 loop
    begin
      execute format('update public.ff_shipments set %1$I = $1 where id = $2 and %1$I is null', r.col) using r.d, r.id;
      if found then insert into public._sync2479_keydates values (r.id, r.col) on conflict do nothing; end if;
    exception when others then raise notice 'Key date % on % not filled: %', r.col, r.id, sqlerrm;
    end;
  end loop;
  perform set_config('app.keydate_tick_sync', '', true);
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
end $$;

commit;
