-- A second run stops here and changes nothing; 3764_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3764 and signature = '(done)') then raise exception '3764 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3764 Fleet follows the container dates typed on a Kinetic booking (Siddharth, 27 Dec: yes). Before: the booking said "Gated in" and Fleet said "Available".
--   * Each typed date is recorded as the move of the same name, by the same pairs the detention clock already uses: Empty picked up, Gated in, Sailed, Discharged, Delivered, Empty back.
--   * Nothing is invented: a move that does not follow from where the container stands is left out, and typing the date is never refused because of it.
--   * A date corrected or erased takes its move along, with the later ones typed on the same booking, as long as nobody recorded a move by hand after it.
--   * Only the booking that holds the container moves it. A date typed later on an old booking leaves the container where it is.
--   * A move with papers (the agent's, or one recorded by hand) takes the place of the one made from the date.
--   * Dates typed before this file move nothing until a date of that container is typed or corrected.
-- The detention clock, free days and M&R do not change: a typed date already counted first, and the move carries the same date.
create or replace function public._kl_typed_note() returns text language sql immutable set search_path to 'public' as $$ select 'From the date typed on the booking' $$;

/* takes the newest move of a container back, if it was made from a typed date; the container stands where it stood before it */
create or replace function public._kl_typed_move_off(p_event uuid, p_why text) returns void language plpgsql security definer set search_path to 'public' as $$
declare e public.container_events%rowtype; v_prev public.container_events%rowtype;
begin
  select * into e from public.container_events where id = p_event;
  update public.container_events set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = p_why where id = e.id;
  select * into v_prev from public.container_events where container_id = e.container_id and cancelled_at is null order by event_at desc, created_at desc limit 1;
  if e.event = 'gate_out_depot' then update public.booking_containers set picked_at = null where container_id = e.container_id and booking_id = e.booking_id and released_at is null and picked_at = e.event_at;
  elsif e.event = 'gate_in_depot' then
    update public.booking_containers x set released_at = null, release_reason = null where x.container_id = e.container_id and x.booking_id = e.booking_id and x.released_at = e.event_at and x.release_reason = 'returned'
       and not exists (select 1 from public.booking_containers o where o.container_id = e.container_id and o.released_at is null);
  end if;
  update public.containers c set fleet_status = nullif(e.from_status, 'new'), status = public.kl_legacy_status(nullif(e.from_status, 'new'), c.status), last_event_at = v_prev.event_at, updated_at = now(),
         current_booking_id = case when e.event = 'gate_out_depot' then null else e.booking_id end,
         current_depot_id = case when e.event = 'gate_out_depot' then e.depot_id end,
         current_port = coalesce(v_prev.port, (select public._kl_port_key(b.pol) from public.bookings b where b.id = e.booking_id), c.current_port)
   where c.id = e.container_id;
end $$;

create or replace function public._kl_fleet_follow(p_booking uuid, p_no text) returns void language plpgsql security definer set search_path to 'public' as $$
declare b record; c public.containers%rowtype; e record; r record; v_bad uuid; v_last timestamptz; v_at timestamptz; v_cro uuid; v_row boolean;
begin
  select x.id, x.tenant_id, x.pol, x.pod, x.depot_id, x.return_depot_id into b from public.bookings x
   where x.id = p_booking and x.module = 'nvocc' and not coalesce(x.cancelled, false) and not coalesce(x.voided, false);
  if not found or not public.kl_tenant(b.tenant_id) then return; end if;
  select * into c from public.containers x where x.tenant_id = b.tenant_id and upper(regexp_replace(x.container_no, '\s', '', 'g')) = upper(regexp_replace(p_no, '\s', '', 'g')) limit 1 for update;
  if not found or exists (select 1 from public.booking_containers o where o.container_id = c.id and o.booking_id <> p_booking and o.released_at is null) then return; end if;

  -- a date that was corrected or erased: its move and those after it go, newest first, unless somebody recorded a later one by hand
  select m.id into v_bad from public.container_events m where m.container_id = c.id and m.booking_id = p_booking and m.cancelled_at is null and m.source = 'system' and m.note = public._kl_typed_note()
     and not exists (select 1 from public._kl_typed_dates(p_booking, c.container_no) t where t.event = m.event and t.d = public.kl_local_date(m.event_at))
     and not exists (select 1 from public.container_events h where h.container_id = c.id and h.cancelled_at is null and (h.event_at, h.created_at) > (m.event_at, m.created_at)
                        and (h.source <> 'system' or h.note is distinct from public._kl_typed_note() or h.booking_id is distinct from p_booking))
   order by m.event_at, m.created_at limit 1;
  if v_bad is not null then
    for e in select m.id from public.container_events m where m.container_id = c.id and m.cancelled_at is null and (m.event_at, m.created_at) >= (select z.event_at, z.created_at from public.container_events z where z.id = v_bad)
              order by m.event_at desc, m.created_at desc loop
      perform public._kl_typed_move_off(e.id, 'The date on the booking was changed'); end loop;
  end if;

  for r in select * from public._kl_typed_dates(p_booking, c.container_no) t order by t.seq loop
    select * into c from public.containers x where x.id = c.id;
    select x.cro_id into v_cro from public.booking_containers x where x.container_id = c.id and x.booking_id = p_booking and x.released_at is null; v_row := found;
    -- a container that is not (or no longer) on this booking stays where it is; one that is only named on it comes on with the pick-up
    if not v_row and (r.event <> 'gate_out_depot' or public._kl_closed(p_booking) or exists (select 1 from public.booking_containers x where x.container_id = c.id and x.booking_id = p_booking)) then continue; end if;
    if exists (select 1 from public.container_events x where x.container_id = c.id and x.booking_id = p_booking and x.event = r.event and x.cancelled_at is null)
       or not exists (select 1 from public.container_status_transitions s where s.event = r.event and s.from_status = coalesce(c.fleet_status, 'new') and not s.admin_only) then continue; end if;
    -- noon of the day; several on one day stand in their order, and none lies ahead of now
    v_at := least(public._kl_noon_ist(r.d) + r.seq * interval '1 minute', now() + r.seq * interval '1 second');
    select max(x.event_at) into v_last from public.container_events x where x.container_id = c.id and x.cancelled_at is null;
    if v_last >= v_at then if public.kl_local_date(v_last) > r.d then continue; end if; v_at := v_last + interval '1 second'; end if;
    begin
      insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, port, depot_id, source, note)
      values (b.tenant_id, c.id, r.event, v_at, p_booking, public._kl_port_key(case when r.seq <= 3 then b.pol else b.pod end),
              case r.event when 'gate_out_depot' then coalesce(c.current_depot_id, public._depot_now((select k.depot_id from public.cro_documents k where k.id = v_cro)), public._depot_now(b.depot_id))
                           when 'gate_in_depot' then public._depot_now(b.return_depot_id) end, 'system', public._kl_typed_note());
      -- back without a depot on the booking: not in the depot it left from
      if r.event = 'gate_in_depot' and b.return_depot_id is null then update public.containers set current_depot_id = null, depot = null where id = c.id; end if;
    exception when others then
      raise warning '3764: % on % was not recorded in Fleet: %', r.event, c.container_no, sqlerrm; exit; -- the date itself is always kept
    end;
  end loop;
end $$;

/* the typed dates of one container on one booking, each with its move: the pairs of _kl_boxes */
create or replace function public._kl_typed_dates(p_booking uuid, p_no text) returns table (seq int, event text, d date) language sql stable security definer set search_path to 'public' as $$
  select s.seq, s.event, min(public.kl_local_date(m.completed_at)) from public.container_activity_marks m
    join (values (1, 'gate_out', 'gate_out_depot'), (2, 'gate_in', 'gate_in_port'), (3, 'vessel_sailed', 'load'), (4, 'discharge', 'discharge'), (5, 'delivery', 'gate_out_port'), (6, 'empty_return', 'gate_in_depot')) s(seq, key, event) on s.key = m.key
   where m.booking_id = p_booking and upper(regexp_replace(m.container_no, '\s', '', 'g')) = upper(regexp_replace(p_no, '\s', '', 'g')) and m.completed_at is not null group by 1, 2 $$;

create or replace function public.tg_kl_fleet_follow() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v public.container_activity_marks := coalesce(new, old);
begin
  if v.key in ('gate_out', 'gate_in', 'vessel_sailed', 'discharge', 'delivery', 'empty_return') and public.kl_tenant(v.tenant_id) then perform public._kl_fleet_follow(v.booking_id, v.container_no); end if;
  return null;
end $$;
drop trigger if exists zy_kl_fleet_follow on public.container_activity_marks;
create trigger zy_kl_fleet_follow after insert or delete or update of completed_at on public.container_activity_marks for each row execute function public.tg_kl_fleet_follow();

/* the real move, with its time and papers, takes the place of the one made from the date (only while that is the newest) */
create or replace function public.tg_kl_typed_move_gives_way() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare e record;
begin
  if new.source = 'system' then return new; end if;
  select x.id, x.event, x.source, x.note, x.booking_id into e from public.container_events x where x.container_id = new.container_id and x.cancelled_at is null order by x.event_at desc, x.created_at desc limit 1;
  if found and e.source = 'system' and e.note = public._kl_typed_note() and e.event = new.event and (new.booking_id is null or new.booking_id = e.booking_id) then
    new.booking_id := e.booking_id; perform public._kl_typed_move_off(e.id, 'Recorded by hand or by the agent'); end if;
  return new;
end $$;
drop trigger if exists a0_kl_typed_move_gives_way on public.container_events;
create trigger a0_kl_typed_move_gives_way before insert on public.container_events for each row execute function public.tg_kl_typed_move_gives_way();

do $$ declare f text; begin
  foreach f in array array['_kl_typed_note()', '_kl_typed_move_off(uuid,text)', '_kl_fleet_follow(uuid,text)', '_kl_typed_dates(uuid,text)', 'tg_kl_fleet_follow()', 'tg_kl_typed_move_gives_way()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
end $$;
insert into public._functions_before (migration, signature, body) values (3764, '(done)', 'select 1');
