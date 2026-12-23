/* Kinetic MNR like RKS (24 Dec). NOT APPLIED until Siddharth says yes.
   1. The free-days clock of an NVOCC box reads the dates the team enters (container_activity_marks) when no move is recorded on the Fleet page. Before this it read only the moves, of which there are none, so it never started.
   2. kl_mnr_boxes(): every box of an open NVOCC booking in the shape of rks_mnr_boxes(), so the MNR page, Empty offloading status, Home and the reports are the same screens as RKS. No amounts. */
create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
begin if n <> 1 then raise exception 'swap on %: found % times: %', p_fn, n, left(p_old, 80); end if; execute replace(d, p_old, p_new); end $$;

create or replace function public._kl_mark(p_booking uuid, p_key text, p_no text) returns date language sql stable security definer set search_path to 'public' as $$
  select min((m.completed_at at time zone 'Asia/Kolkata')::date) from public.container_activity_marks m where m.booking_id = p_booking and m.key = p_key and m.completed_at is not null and upper(btrim(m.container_no)) = upper(btrim(p_no)) $$;
revoke all on function public._kl_mark(uuid, text, text) from public, anon, authenticated;

do $m$ begin
  perform pg_temp.swap('public.kl_box_clock(uuid)', $a$      (select public.kl_local_date(min(e.event_at)) from public.container_events e
        where e.container_id = x.cid and e.booking_id = b.id and e.cancelled_at is null
          and e.event = case when b.direction = 'Export' then 'gate_out_depot' else 'discharge' end) ev_start$a$,
   $a$      coalesce((select public.kl_local_date(min(e.event_at)) from public.container_events e
        where e.container_id = x.cid and e.booking_id = b.id and e.cancelled_at is null
          and e.event = case when b.direction = 'Export' then 'gate_out_depot' else 'discharge' end),
        public._kl_mark(b.id, case when b.direction = 'Export' then 'gate_out' else 'discharge' end, x.cno)) ev_start$a$);
  perform pg_temp.swap('public.kl_box_clock(uuid)', $a$      (select public.kl_local_date(min(e.event_at)) from public.container_events e
        where e.container_id = ev.cid and e.cancelled_at is null
          and e.event = case when b.direction = 'Export' then 'gate_in_port' else 'gate_in_depot' end
          and public.kl_local_date(e.event_at) >= ev.ev_start) ev_end$a$,
   $a$      coalesce((select public.kl_local_date(min(e.event_at)) from public.container_events e
        where e.container_id = ev.cid and e.cancelled_at is null
          and e.event = case when b.direction = 'Export' then 'gate_in_port' else 'gate_in_depot' end
          and public.kl_local_date(e.event_at) >= ev.ev_start),
        case when ev.ev_start is not null then public._kl_mark(b.id, case when b.direction = 'Export' then 'gate_in' else 'empty_return' end, ev.cno) end) ev_end$a$);
end $m$;

create or replace function public.kl_mnr_boxes() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or auth.uid() is null or not public.kl_tenant(v_t) or not (public.can_read_nvocc() or public.can('kl.dnd.view')) then return '[]'; end if;
  return (
  with b as materialized (
    select b.* from public.bookings b where b.tenant_id = v_t and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
       and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)
       -- bookings brought over from the old ERP whose boxes are all back: MNR has nothing left to do on them
       and not (exists (select 1 from public.booking_containers q where q.booking_id = b.id) and not exists (select 1 from public.booking_containers q where q.booking_id = b.id and q.release_reason is distinct from 'history_backfill'))),
  d as materialized (select m.booking_id, max(m.completed_at) filter (where m.key = 'lc_do_released') do_out from public.booking_milestones m join b on b.id = m.booking_id group by 1),
  k as materialized (select m.booking_id, upper(btrim(m.container_no)) no, jsonb_object_agg(m.key, (m.completed_at at time zone 'Asia/Kolkata')::date) j from public.container_activity_marks m join b on b.id = m.booking_id where m.completed_at is not null group by 1, 2),
  x as (
    select b.id bid, c.id cid, c.container_no cno, bc.size_group, bc.seal_no, bc.released_at, coalesce(k.j, '{}') j
      from b left join public.booking_containers bc on bc.booking_id = b.id and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'handed_to_import')
      left join public.containers c on c.id = bc.container_id left join k on k.booking_id = b.id and k.no = upper(btrim(c.container_no))),
  s as (select bid, min((j ->> 'vessel_sailed')::date) sailed from x group by 1),
  y as (
    select x.*, b.direction, case when b.direction = 'Import' then coalesce(cl.free_days, b.free_days_dest) else b.free_days_dest end fd,
           case when b.direction = 'Import' then coalesce(cl.clock_start, (x.j ->> 'discharge')::date) else (x.j ->> 'discharge')::date end st,
           coalesce((x.j ->> 'empty_return')::date, case when b.direction = 'Import' then cl.clock_end end, (x.released_at at time zone 'Asia/Kolkata')::date) back
      from x join b on b.id = x.bid left join lateral (select q.free_days, q.clock_start, q.clock_end from public.kl_box_clock(x.bid) q where q.container_id = x.cid limit 1) cl
        on b.direction = 'Import' and public.can_read_nvocc() and x.j ? 'discharge')
  select coalesce(jsonb_agg(jsonb_build_object('nv', true, 'ff_id', b.id, 'ref', b.booking_ref, 'booking_type', b.direction, 'customer', b.booking_party_name, 'shipper', b.shipper, 'line_name', nullif(concat_ws(' ', b.vessel_name, b.voyage_no), ''),
      'pol', b.pol, 'pod', b.pod, 'fpod', coalesce(nullif(btrim(b.final_place_of_discharge), ''), b.pod), 'cfs_name', nullif(btrim(b.cfs), ''), 'booking_containers', b.container_qty::text, 'booking_size', null, 'booking_ctype', b.container_type,
      'etd', (b.etd at time zone 'Asia/Kolkata')::date, 'eta', coalesce(b.arrival_date::date, (b.eta at time zone 'Asia/Kolkata')::date), 'sailed_on', s.sailed, 'arrived_fpod_on', null, 'cutoff_on', (coalesce(b.planned_cy_cutoff, b.planned_gate_close) at time zone 'Asia/Kolkata')::date, 'export_free_days_pol', b.free_days_origin,
      'container_id', y.cid, 'container_no', y.cno, 'size_type', y.size_group,
      'port_in_on', coalesce(y.j ->> 'port_in', y.j ->> 'discharge'), 'port_out_on', coalesce(y.j ->> 'port_out', y.j ->> 'delivery'), 'cfs_in_on', y.j ->> 'cfs_in', 'cfs_out_on', y.j ->> 'cfs_out', 'empty_return_on', y.back,
      'empty_pickup_on', y.j ->> 'gate_out', 'stuffed_on', y.j ->> 'stuffing_done', 'gate_in_on', y.j ->> 'gate_in', 'loaded_on', y.j ->> 'vessel_load',
      'has_eir', true, 'damage', null, 'clock_from', y.st, 'free_days', y.fd, 'free_ends_on', case when y.st is not null and y.fd is not null then y.st + y.fd - 1 end,
      'days_left', case when y.st is not null and y.fd is not null and y.back is null then y.st + y.fd - 1 - v_today end, 'over_days', case when y.st is not null and y.fd is not null and y.back is null then greatest(0, v_today - (y.st + y.fd - 1)) end,
      'hbl_no', b.hbl_no, 'mbl_no', b.mbl_no, 'vessel_name', b.vessel_name, 'voyage_no', b.voyage_no, 'seal_no', y.seal_no, 'do_released_on', case when b.direction = 'Import' then coalesce((d.do_out at time zone 'Asia/Kolkata')::date, (select max(o.issued_at at time zone 'Asia/Kolkata')::date from public.kl_delivery_orders o where o.booking_id = b.id and o.voided_at is null)) end)
      order by b.booking_ref, y.cno), '[]')
    from y join b on b.id = y.bid left join s on s.bid = b.id left join d on d.booking_id = b.id);
end $$;
revoke all on function public.kl_mnr_boxes() from public, anon; grant execute on function public.kl_mnr_boxes() to authenticated;
