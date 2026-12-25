-- 2471 (Siddharth, 21 Dec 2026, his words): "if there are same things on two different parts of the ERP, they should be in sync for sure."
--
-- Kinetic fleet, three pairs that drifted apart (live, 21 Dec):
--   * Port: containers.port (old, typed, read by Reports and the box balance) vs containers.current_port (moves, read by Fleet and the
--     map). 251 of 346 boxes showed a different port on the two screens.
--   * Depot: containers.depot (old typed name) vs containers.current_depot_id (moves). 180 boxes had a typed depot only; on 158 the
--     typed depot was not the linked one.
--   * Status: containers.status (old words) vs containers.fleet_status (moves). kl_container_events_apply already writes both, but an
--     edit of the old status on the box form did not move fleet_status, and off-hire, leased-out and total-loss boxes kept their old
--     words (4 off-hire boxes read "Loaded Full").
-- And the boxes on a booking, kept in two places:
--   * bookings.container_nos / container_details (the numbers typed on the booking) vs booking_containers (allocations from the
--     Containers & CRO tab and depot moves). An allocation did not appear in the booking's box list, and a typed number was not an
--     allocation, so detention, "where is my box" and the BL pending list could not find it.
--
-- After:
--   1) kl_container_pairs (BEFORE INSERT OR UPDATE on containers): whichever side of a pair is changed, the other follows.
--   2) kl_legacy_status also names off_hire, leased_out, total_loss, discharged, in_transshipment and full_out.
--   3) kl_booking_box_to_list (AFTER INSERT OR UPDATE on booking_containers): an allocated or attached box is added to the booking's box
--      list; a box unallocated before it left the depot is taken off it.
--   4) kl_booking_list_to_boxes (AFTER INSERT OR UPDATE on bookings): a box number typed on an NVOCC booking that is in the fleet and on
--      no other live booking becomes an allocation (Import: attached, with the box's current booking set, as kl_attach_import_box does);
--      a typed number removed before the box left the depot is unallocated. A box that cannot be allocated stays typed only: the save never
--      fails because of this.
--   5) guard_booking_container_numbers lets those two pushes through (setting app.kl_box_sync) and reads the free/busy state from
--      fleet_status as well as the old words, so a box can be free in one rule and busy in the other no more.
-- Kinetic only (containers, bookings and booking_containers are Kinetic NVOCC tables). Existing rows are put in step by
-- 2479_sync_backfill.sql, run separately. Undo: 2471_undo.sql.
begin;

create or replace function public.kl_legacy_status(p_fleet text, p_old text)
returns text language sql immutable as $$
  select case p_fleet
    when 'available' then 'AVAILABLE'
    when 'empty_out' then 'Pickup by Shipper'
    when 'full_in' then 'Gate In Full'
    when 'on_vessel' then 'Loaded Full'
    when 'in_transshipment' then 'Loaded Full'
    when 'discharged' then 'Discharged'
    when 'full_out' then 'Out Full'
    when 'empty_returned' then 'Gate In Empty'
    when 'damaged' then 'UNDER REPAIRE'
    when 'off_hire' then 'OFF HIRE'
    when 'leased_out' then 'LEASED OUT'
    when 'total_loss' then 'TOTAL LOSS'
    else p_old end $$;

-- The old words back to the move state. Unknown words keep the current move state.
create or replace function public.kl_fleet_from_legacy(p_old text, p_fleet text)
returns text language sql immutable as $$
  select case upper(btrim(coalesce(p_old, '')))
    when 'AVAILABLE' then 'available'
    when 'PICKUP BY SHIPPER' then 'empty_out'
    when 'GATE IN FULL' then 'full_in'
    when 'LOADED FULL' then 'on_vessel'
    when 'DISCHARGED' then 'discharged'
    when 'OUT FULL' then 'full_out'
    when 'GATE IN EMPTY' then 'empty_returned'
    when 'UNDER REPAIRE' then 'damaged'
    when 'UNDER REPAIR' then 'damaged'
    when 'OFF HIRE' then 'off_hire'
    when 'LEASED OUT' then 'leased_out'
    when 'TOTAL LOSS' then 'total_loss'
    else p_fleet end $$;

create or replace function public.kl_container_pairs()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_id uuid;
begin
  -- Port
  if tg_op = 'INSERT' then
    new.current_port := coalesce(new.current_port, new.port);
    new.port := coalesce(new.port, new.current_port);
  elsif new.current_port is distinct from old.current_port and new.port is not distinct from old.port then
    new.port := coalesce(new.current_port, new.port);
  elsif new.port is distinct from old.port and new.current_port is not distinct from old.current_port then
    new.current_port := new.port;
  end if;

  -- Depot
  if new.current_depot_id is not null
     and (tg_op = 'INSERT' and new.depot is null
          or tg_op = 'UPDATE' and new.current_depot_id is distinct from old.current_depot_id and new.depot is not distinct from old.depot) then
    select name into v_name from public.empty_depots where id = new.current_depot_id;
    new.depot := coalesce(v_name, new.depot);
  elsif nullif(btrim(coalesce(new.depot, '')), '') is not null
     and (tg_op = 'INSERT' and new.current_depot_id is null
          or tg_op = 'UPDATE' and new.depot is distinct from old.depot and new.current_depot_id is not distinct from old.current_depot_id) then
    select id into v_id from public.empty_depots
     where tenant_id = new.tenant_id and upper(btrim(name)) = upper(btrim(new.depot)) order by created_at limit 1;
    new.current_depot_id := v_id;  -- a depot that is not in the depot list leaves no link, rather than a wrong one
  end if;

  -- Status
  if tg_op = 'INSERT' then
    if new.fleet_status is null and new.status is not null then new.fleet_status := public.kl_fleet_from_legacy(new.status, null);
    elsif new.fleet_status is not null and new.status is null then new.status := public.kl_legacy_status(new.fleet_status, null); end if;
  elsif new.fleet_status is distinct from old.fleet_status and new.status is not distinct from old.status then
    new.status := public.kl_legacy_status(new.fleet_status, new.status);
  elsif new.status is distinct from old.status and new.fleet_status is not distinct from old.fleet_status then
    new.fleet_status := public.kl_fleet_from_legacy(new.status, new.fleet_status);
  end if;
  return new;
end $$;

drop trigger if exists ab_kl_container_pairs on public.containers;
create trigger ab_kl_container_pairs before insert or update on public.containers
  for each row execute function public.kl_container_pairs();

-- 5) The typed-number guard: let the two pushes below through, and treat a box as free only when both words agree it is.
create or replace function public.guard_booking_container_numbers()
returns trigger language plpgsql set search_path to 'public' as $$
declare
  v_new text[]; v_old text[]; n text; v_problem text; v_status text; v_fleet text; v_other text;
begin
  if coalesce(current_setting('app.kl_box_sync', true), '') = '1' then return new; end if;  -- 2471: an allocation adding its own box
  v_new := public.numbers_in_details(new.container_details);
  v_old := case when tg_op = 'UPDATE' then public.numbers_in_details(old.container_details) else '{}'::text[] end;
  foreach n in array v_new loop
    continue when n = any (v_old);
    v_problem := public.iso6346_problem(n);
    if v_problem is not null then
      raise exception 'Container % : %', n, v_problem using errcode = 'check_violation';
    end if;
    select c.status, c.fleet_status into v_status, v_fleet from public.containers c where c.tenant_id = new.tenant_id and upper(c.container_no) = n limit 1;
    if not found then
      raise exception 'Container % is not in the fleet. Add it to the fleet first.', n using errcode = 'check_violation';
    end if;
    if not (coalesce(v_fleet, '') in ('available', 'empty_returned')
            or (v_fleet is null and upper(coalesce(v_status, '')) in ('AVAILABLE', 'GATE IN EMPTY'))) then
      raise exception 'Container % is not available (status: %).', n, coalesce(v_status, v_fleet, 'unknown') using errcode = 'check_violation';
    end if;
    -- a box on a closed booking (lifecycle Close done) is free for the next booking; so is one whose allocation there was released
    select b.booking_ref into v_other from public.bookings b
     where b.tenant_id = new.tenant_id and b.id <> new.id
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
       and n = any (public.numbers_in_details(b.container_details))
       and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)
       and not exists (select 1 from public.booking_containers bc join public.containers c on c.id = bc.container_id
                        where bc.booking_id = b.id and upper(c.container_no) = n and bc.released_at is not null)
     limit 1;
    if v_other is not null then
      raise exception 'Container % is already on booking %.', n, v_other using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end $$;

-- 3) Allocation -> the booking's box list.
create or replace function public.kl_booking_box_to_list()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_no text; v_prev text;
begin
  if coalesce(current_setting('app.kl_box_sync', true), '') = '1' then return null; end if;
  select container_no into v_no from public.containers where id = new.container_id;
  if v_no is null then return null; end if;
  v_prev := coalesce(current_setting('app.kl_box_sync', true), '');
  perform set_config('app.kl_box_sync', '1', true);
  if new.released_at is null then
    update public.bookings set container_nos = array_append(container_nos, v_no)
     where id = new.booking_id and not (upper(v_no) = any (select upper(x) from unnest(container_nos) x));
  elsif tg_op = 'UPDATE' and old.released_at is null and new.picked_at is null
        and coalesce(new.release_reason, '') in ('unallocated', 'removed_from_booking') then
    -- the list is rebuilt from container_details (sync_container_numbers), so the box's row comes off there
    update public.bookings set container_details = (
             select coalesce(jsonb_agg(d order by ord), '[]'::jsonb)
               from jsonb_array_elements(coalesce(container_details, '[]'::jsonb)) with ordinality as t(d, ord)
              where upper(btrim(coalesce(d ->> 'containerNo', ''))) <> upper(v_no))
     where id = new.booking_id and upper(v_no) = any (select upper(x) from unnest(container_nos) x);
  end if;
  perform set_config('app.kl_box_sync', v_prev, true);
  return null;
end $$;

drop trigger if exists zz_kl_booking_box_to_list on public.booking_containers;
create trigger zz_kl_booking_box_to_list after insert or update on public.booking_containers
  for each row execute function public.kl_booking_box_to_list();

-- 4) The booking's box list -> allocations.
create or replace function public.kl_booking_list_to_boxes()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_new text[]; v_old text[]; n text; c public.containers%rowtype; v_prev text;
begin
  if coalesce(current_setting('app.kl_box_sync', true), '') = '1' then return null; end if;
  if coalesce(new.module, '') <> 'nvocc' or coalesce(new.cancelled, false) or coalesce(new.voided, false) then return null; end if;
  v_new := array(select upper(x) from unnest(coalesce(new.container_nos, '{}')) x);
  v_old := case when tg_op = 'UPDATE' then array(select upper(x) from unnest(coalesce(old.container_nos, '{}')) x) else '{}'::text[] end;
  if v_new = v_old then return null; end if;
  v_prev := coalesce(current_setting('app.kl_box_sync', true), '');
  perform set_config('app.kl_box_sync', '1', true);

  foreach n in array v_new loop
    continue when n = any (v_old);
    select * into c from public.containers where tenant_id = new.tenant_id and upper(container_no) = n;
    continue when not found;
    continue when exists (select 1 from public.booking_containers where container_id = c.id and booking_id = new.id and released_at is null);
    begin
      if new.direction = 'Import' then
        update public.booking_containers set released_at = now(), release_reason = 'handed_to_import'
         where container_id = c.id and released_at is null;
        insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, picked_at)
        values (new.tenant_id, new.id, c.id, public.kl_size_group(c.size, c.container_type), now());
        update public.containers set current_booking_id = new.id where id = c.id;
      elsif not exists (select 1 from public.booking_containers where container_id = c.id and released_at is null) then
        insert into public.booking_containers (tenant_id, booking_id, container_id, size_group)
        values (new.tenant_id, new.id, c.id, public.kl_size_group(c.size, c.container_type));
      end if;
    exception when others then null;  -- typed only; the booking save goes through
    end;
  end loop;

  foreach n in array v_old loop
    continue when n = any (v_new);
    update public.booking_containers bc set released_at = now(), release_reason = 'removed_from_booking'
      from public.containers k
     where k.id = bc.container_id and upper(k.container_no) = n and bc.booking_id = new.id
       and bc.released_at is null and bc.picked_at is null;
  end loop;

  perform set_config('app.kl_box_sync', v_prev, true);
  return null;
end $$;

drop trigger if exists zz_kl_booking_list_to_boxes on public.bookings;
create trigger zz_kl_booking_list_to_boxes after insert or update of container_nos, container_details on public.bookings
  for each row execute function public.kl_booking_list_to_boxes();

commit;
