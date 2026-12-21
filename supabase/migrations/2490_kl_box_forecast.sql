-- 2490 Kinetic box availability forecast per port, day by day for the next 14 days (Siddharth, 21 Dec).
-- New read-only function, nothing else changes. Admin only, like Box balance (1011).
--
-- Per port and size it starts from the boxes Available today, then walks the 14 days:
--   comes in  : empty returned boxes (today); boxes on a vessel or full at the POD (POD ETA + turnaround days, today
--               at the earliest); empty moves arriving (to port, ETA); leases out ending (lease port, end date)
--   goes out  : NVOCC bookings not shipped on board and not yet fully picked up (POL, ETD, any direction incl. cross
--               trade; a booking with no ETD counts only if made in the last 60 days);
--               planned empty moves (from port, planned sail date); leases in ending (lease port, end date)
-- Undated items are not placed on a day; they are counted in no_date_in / no_date_out so nothing is hidden.
-- Damaged boxes are counted as under_repair, not as available.
create or replace function public.kl_box_forecast(p_turnaround integer default 5)
returns table(port text, size_group text, available integer, under_repair integer,
              in_7 integer, out_7 integer, bal_7 integer, in_14 integer, out_14 integer, bal_14 integer,
              lowest integer, short_on date, no_date_in integer, no_date_out integer, days jsonb)
language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_t uuid := public.auth_tenant_id(); v_turn int := greatest(coalesce(p_turnaround, 5), 0);
begin
  perform public.kl_admin_check();
  return query
  with box as (
    select c.id, public.kl_box_port(c) p, public.kl_size_group(c.size, c.container_type) sg, c.fleet_status fs, c.current_booking_id bk
      from public.containers c where c.tenant_id = v_t
  ), ev as (
    -- comes in
    select b.p, b.sg, current_date d, 1 q from box b where b.fs = 'empty_returned'
    union all
    select coalesce(nullif(trim(bk.pod), ''), b.p), b.sg,
           case when coalesce(vv.pod_eta, vv.eta, bk.eta) is null then null
                else greatest(coalesce(vv.pod_eta, vv.eta, bk.eta)::date + v_turn, current_date) end, 1
      from box b join public.bookings bk on bk.id = b.bk left join public.vessel_voyages vv on vv.id = bk.voyage_id
     where b.fs in ('on_vessel', 'discharged', 'full_out')
    union all
    select m.to_port, b.sg, coalesce(m.eta::date, null), 1
      from public.kl_empty_moves m join public.kl_empty_move_boxes mb on mb.move_id = m.id join box b on b.id = mb.container_id
     where m.tenant_id = v_t and m.status in ('planned', 'sailed') and mb.arrived_at is null
    union all
    select coalesce(nullif(trim(l.port), ''), b.p), b.sg, l.end_date::date, 1
      from public.kl_leases l join public.kl_lease_boxes lb on lb.lease_id = l.id join box b on b.id = lb.container_id
     where l.tenant_id = v_t and l.direction = 'out' and l.status = 'active' and lb.off_at is null and l.end_date is not null
    -- goes out
    union all
    select coalesce(nullif(trim(bk.pol), ''), '—'), public.kl_booking_size_group(bk.size_of_container, bk.container_type), bk.etd::date,
           -greatest(coalesce(nullif(bk.container_qty, 0), nullif(substring(coalesce(bk.number_of_containers, '') from '\d+'), '')::int, 0)
             - (select count(*) from public.booking_containers bc where bc.booking_id = bk.id and bc.picked_at is not null
                  and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')), 0)
      from public.bookings bk
     where bk.tenant_id = v_t and bk.module = 'nvocc' and not coalesce(bk.cancelled, false) and not coalesce(bk.voided, false)
       and bk.shipped_on_board is null
       and (bk.etd::date >= current_date or (bk.etd is null and bk.created_at >= current_date - 60))
    union all
    select m.from_port, b.sg, m.planned_sail_on::date, -1
      from public.kl_empty_moves m join public.kl_empty_move_boxes mb on mb.move_id = m.id join box b on b.id = mb.container_id
     where m.tenant_id = v_t and m.status = 'planned' and b.fs = 'available'
    union all
    select coalesce(nullif(trim(l.port), ''), b.p), b.sg, l.end_date::date, -1
      from public.kl_leases l join public.kl_lease_boxes lb on lb.lease_id = l.id join box b on b.id = lb.container_id
     where l.tenant_id = v_t and l.direction = 'in' and l.status = 'active' and lb.off_at is null and l.end_date is not null and b.fs = 'available'
  ), evd as (
    select e.p, e.sg, case when e.d is not null and e.d < current_date then current_date else e.d end d, e.q from ev e where e.q <> 0 and e.p is not null
  ), keys as (
    select b.p, b.sg from box b where b.fs in ('available', 'damaged') and b.p is not null
    union select e.p, e.sg from evd e where e.d is null or e.d <= current_date + 14
  ), base as (
    select k.p, k.sg,
           (select count(*)::int from box b where b.p = k.p and b.sg = k.sg and b.fs = 'available') av,
           (select count(*)::int from box b where b.p = k.p and b.sg = k.sg and b.fs = 'damaged') rep
      from keys k
  ), daily as (
    select bs.p, bs.sg, g.d::date d,
           coalesce(sum(e.q) filter (where e.q > 0), 0)::int din, coalesce(-sum(e.q) filter (where e.q < 0), 0)::int dout
      from base bs cross join generate_series(current_date, current_date + 14, interval '1 day') g(d)
      left join evd e on e.p = bs.p and e.sg = bs.sg and e.d = g.d::date
     group by 1, 2, 3
  ), run as (
    select d.*, bs.av + sum(d.din - d.dout) over (partition by d.p, d.sg order by d.d) bal from daily d join base bs on bs.p = d.p and bs.sg = d.sg
  )
  select bs.p, bs.sg, bs.av, bs.rep,
         (select coalesce(sum(r.din), 0)::int from run r where r.p = bs.p and r.sg = bs.sg and r.d <= current_date + 7),
         (select coalesce(sum(r.dout), 0)::int from run r where r.p = bs.p and r.sg = bs.sg and r.d <= current_date + 7),
         (select r.bal::int from run r where r.p = bs.p and r.sg = bs.sg and r.d = current_date + 7),
         (select coalesce(sum(r.din), 0)::int from run r where r.p = bs.p and r.sg = bs.sg),
         (select coalesce(sum(r.dout), 0)::int from run r where r.p = bs.p and r.sg = bs.sg),
         (select r.bal::int from run r where r.p = bs.p and r.sg = bs.sg and r.d = current_date + 14),
         (select min(r.bal)::int from run r where r.p = bs.p and r.sg = bs.sg),
         (select min(r.d) from run r where r.p = bs.p and r.sg = bs.sg and r.bal < 0),
         (select coalesce(sum(e.q), 0)::int from evd e where e.p = bs.p and e.sg = bs.sg and e.d is null and e.q > 0),
         (select coalesce(-sum(e.q), 0)::int from evd e where e.p = bs.p and e.sg = bs.sg and e.d is null and e.q < 0),
         (select jsonb_agg(jsonb_build_object('d', r.d, 'in', r.din, 'out', r.dout, 'bal', r.bal) order by r.d) from run r where r.p = bs.p and r.sg = bs.sg)
    from base bs
   where bs.p <> '—'
      or exists (select 1 from evd e where e.p = bs.p and e.sg = bs.sg and e.q < 0)
   order by bs.p, bs.sg;
end $function$;

revoke all on function public.kl_box_forecast(integer) from public, anon;
grant execute on function public.kl_box_forecast(integer) to authenticated;
