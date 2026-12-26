-- A second run stops here and changes nothing; 3563_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3563 and signature = '(done)') then raise exception '3563 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3563 Kinetic NVOCC: eight stages for every booking (D10), worked out in one place, and the status word that goes with them. Reuses 3160 by hand.
-- Booked, Empty picked up, Gated in, Sailed, BL released, Arrived, Delivered, Empty back. A stage is reached by a date the team typed, a recorded move, the
-- shipped-on-board date or a BL paper, never because a planned date has passed: when the ETD has passed the ERP asks (ask), it does not say Sailed (F72).
-- Lists, the booking page and (round 2) the ship read kl_stages().
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

-- every box of these bookings with its dates: typed first, else the recorded move. 'left' = no longer on this booking's hands (back, or gone on to an import booking)
create or replace function public._kl_boxes(p_tenant uuid, p_ids uuid[] default null)
returns table(booking_id uuid, container_id uuid, container_no text, size_group text, seal_no text, d jsonb, back boolean, back_on date, old_erp boolean, moved_on boolean)
language sql stable security definer set search_path to 'public' as $function$
  with b as materialized (select x.id from public.bookings x where x.tenant_id = p_tenant and x.module = 'nvocc' and (p_ids is null or x.id = any (p_ids))),
  bx as materialized (
    select distinct on (bc.booking_id, bc.container_id) bc.booking_id, bc.container_id, c.container_no, bc.size_group, bc.seal_no, bc.released_at, bc.release_reason
      from b join public.booking_containers bc on bc.booking_id = b.id join public.containers c on c.id = bc.container_id
     where coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking') order by bc.booking_id, bc.container_id, bc.allocated_at desc),
  mk as materialized (select m.booking_id, upper(btrim(m.container_no)) no, jsonb_object_agg(m.key, public.kl_local_date(m.completed_at)) j from public.container_activity_marks m join b on b.id = m.booking_id where m.completed_at is not null group by 1, 2),
  ev as materialized (
    select z.booking_id, z.container_id, jsonb_object_agg(z.k, z.d) j from (
      select e.booking_id, e.container_id, case e.event when 'gate_out_depot' then 'gate_out' when 'gate_in_port' then 'gate_in' when 'load' then 'vessel_sailed' when 'discharge' then 'discharge' when 'gate_out_port' then 'delivery' when 'gate_in_depot' then 'empty_return' end k, min(public.kl_local_date(e.event_at)) d
        from public.container_events e join b on b.id = e.booking_id where e.cancelled_at is null and e.event in ('gate_out_depot', 'gate_in_port', 'load', 'discharge', 'gate_out_port', 'gate_in_depot') group by 1, 2, 3) z group by 1, 2)
  select bx.booking_id, bx.container_id, bx.container_no, bx.size_group, bx.seal_no, j.d, j.d ? 'empty_return' or coalesce(bx.release_reason, '') in ('returned', 'history_backfill', 'booking_closed', 'handed_to_import'),
         coalesce((j.d ->> 'empty_return')::date, case when bx.release_reason = 'returned' then public.kl_local_date(bx.released_at) end), coalesce(bx.release_reason, '') = 'history_backfill', coalesce(bx.release_reason, '') = 'handed_to_import'
    from bx left join mk on mk.booking_id = bx.booking_id and mk.no = upper(btrim(bx.container_no)) left join ev on ev.booking_id = bx.booking_id and ev.container_id = bx.container_id
    cross join lateral (select coalesce(ev.j, '{}') || coalesce(mk.j, '{}') d) j
$function$;
revoke all on function public._kl_boxes(uuid, uuid[]) from public, anon, authenticated;

create or replace function public._kl_stages(p_tenant uuid, p_ids uuid[] default null)
returns table(booking_id uuid, stage_no integer, stage text, status text, steps jsonb, boxes integer, ask text, closed boolean, held boolean)
language sql stable security definer set search_path to 'public' as $function$
  with t as (select public.kl_local_date(now()) d),
  b as materialized (select x.* from public.bookings x where x.tenant_id = p_tenant and x.module = 'nvocc' and (p_ids is null or x.id = any (p_ids))),
  bx as materialized (select * from public._kl_boxes(p_tenant, p_ids)),
  a as (
    select q.booking_id, count(*)::int n, count(*) filter (where q.d ? 'gate_out')::int n_out, min(q.d ->> 'gate_out') d_out, count(*) filter (where q.d ? 'gate_in')::int n_in, max(q.d ->> 'gate_in') d_in,
           count(*) filter (where q.d ? 'vessel_sailed')::int n_sail, min(q.d ->> 'vessel_sailed') d_sail,
           count(*) filter (where q.d ?| array['vessel_arrived', 'discharge', 'port_in', 'port_out', 'cfs_in'])::int n_arr, min(least(q.d ->> 'vessel_arrived', q.d ->> 'discharge', q.d ->> 'port_in', q.d ->> 'port_out', q.d ->> 'cfs_in')) d_arr,
           count(*) filter (where q.d ?| array['discharge', 'port_in'] and not q.back)::int n_dis,
           count(*) filter (where q.d ?| array['delivery', 'cfs_out'])::int n_del, min(least(q.d ->> 'delivery', q.d ->> 'cfs_out')) d_del, count(*) filter (where q.back)::int n_back, max(q.back_on)::text d_back
      from bx q group by 1),
  m as (select z.booking_id, jsonb_object_agg(z.key, public.kl_local_date(z.completed_at)) j from public.booking_milestones z join b on b.id = z.booking_id where z.completed_at is not null group by 1),
  h as (select l.booking_id, bool_or(l.status = 'Released' or l.lifecycle = 'Released' or l.status = 'Issued' and l.bl_type in ('Surrender', 'Seaway', 'Express', 'RFS')) released, bool_or(l.lifecycle in ('Approved', 'Released')) approved
          from public.bls l join b on b.id = l.booking_id where l.role = 'House' and l.status <> 'Cancelled' group by 1),
  f as (
    select b.id, b.direction, b.etd, b.eta, b.arrival_date, b.container_qty, coalesce(b.cancelled, false) or coalesce(b.voided, false) cancelled, b.hold_reason is not null and b.workflow_status = 'Hold' held, coalesce(m.j, '{}') ? 'lc_close' closed, coalesce(a.n, 0) nb, a.*,
           m.j mj, coalesce(h.approved, false) or coalesce(m.j, '{}') ? 'lc_hbl_draft_approved' hbl_ok,
           coalesce(a.n_out, 0) > 0 s1, coalesce(a.n, 0) > 0 and a.n_in = a.n s2,
           coalesce(a.n_sail, 0) > 0 or b.shipped_on_board <= t.d s3,
           coalesce(h.released, false) or coalesce(m.j, '{}') ?| array['lc_hbl_released', 'lc_hbl_surrendered', 'lc_do_released'] s4,
           coalesce(a.n_arr, 0) > 0 or b.direction = 'Import' and b.arrival_date <= t.d s5, coalesce(a.n_del, 0) > 0 s6, coalesce(a.n, 0) > 0 and a.n_back = a.n s7,
           least(a.d_sail::date, case when b.shipped_on_board <= t.d then b.shipped_on_board end) d3, least(a.d_arr::date, case when b.direction = 'Import' and b.arrival_date <= t.d then b.arrival_date end) d5
      from b cross join t left join a on a.booking_id = b.id left join m on m.booking_id = b.id left join h on h.booking_id = b.id),
  -- the furthest stage reached. A House BL can be released before the ship sails only on paper, so it counts from Sailed on
  g as (select f.*, case when s7 then 7 when s6 then 6 when s5 then 5 when s3 and s4 then 4 when s3 then 3 when s2 then 2 when s1 then 1 else 0 end no from f)
  select g.id, g.no, (array['Booked', 'Empty picked up', 'Gated in', 'Sailed', 'BL released', 'Arrived', 'Delivered', 'Empty back'])[g.no + 1],
         case when g.cancelled then 'Cancelled' when g.closed then 'Closed' when g.held then 'Hold'
              when g.no = 0 and exists (select 1 from public.cro_documents c where c.booking_id = g.id and c.status = 'Issued' and c.voided_at is null) then 'CRO issued'
              when g.no = 2 and g.hbl_ok then 'BL approved'
              else (array['Booked', 'Empty out', 'Gated in', 'Sailed', 'BL released', 'Arrived', 'Delivered', 'Empty returned'])[g.no + 1] end,
         (select jsonb_agg(jsonb_build_object('name', v.name, 'done', v.done, 'on', v.d, 'n', v.n, 'of', case when v.per_box then g.nb end,
                   -- passed without its own date: the booking is further, this one was never entered
                   -- an import's empty pick-up and gate-in are at the port abroad and are not entered here, so they are not asked for
                   'blank', not v.done and v.i < g.no and not (g.direction = 'Import' and v.i in (1, 2))) order by v.i)
            from (values (0, 'Booked', true, null::date, null::int, false), (1, 'Empty picked up', g.s1, g.d_out::date, g.n_out, true), (2, 'Gated in', g.s2, g.d_in::date, g.n_in, true), (3, 'Sailed', g.s3, g.d3, g.n_sail, true),
              (4, 'BL released', g.s4, coalesce((g.mj ->> 'lc_hbl_released')::date, (g.mj ->> 'lc_hbl_surrendered')::date), null, false), (5, 'Arrived', g.s5, g.d5, g.n_arr, true), (6, 'Delivered', g.s6, g.d_del::date, g.n_del, true), (7, 'Empty back', g.s7, g.d_back::date, g.n_back, true)) v(i, name, done, d, n, per_box)),
         g.nb,
         case when g.cancelled or g.closed or g.held or g.no > 5 or g.no = 5 and (g.direction <> 'Import' or g.nb = 0 or g.n_dis + g.n_back >= g.nb) then null
              when g.no = 5 then 'It arrived' || coalesce(' on ' || public._day(g.d5), '') || '. Enter the Discharged date of every container: the free days start from it.'
              when g.no < 3 and public.kl_local_date(g.etd) < (select d from t) then 'The ship was due to sail on ' || public._day(public.kl_local_date(g.etd)) || '. Did it sail? Enter the Sailed date.'
              when g.no in (3, 4) and public.kl_local_date(g.eta) < (select d from t) then 'The ship was due on ' || public._day(public.kl_local_date(g.eta)) || '. Has it arrived? Enter the Discharged date.' end,
         g.closed, g.held
    from g
$function$;
revoke all on function public._kl_stages(uuid, uuid[]) from public, anon, authenticated;

create or replace function public.kl_stages(p_ids uuid[] default null)
returns table(booking_id uuid, stage_no integer, stage text, status text, steps jsonb, boxes integer, ask text, closed boolean, held boolean)
language sql stable security definer set search_path to 'public' as $function$
  select s.* from public._kl_stages(public.auth_tenant_id(), p_ids) s where public.kl_tenant(public.auth_tenant_id()) and (select public.is_staff()) and (select public.can_read_nvocc())
$function$;
revoke all on function public.kl_stages(uuid[]) from public, anon;
grant execute on function public.kl_stages(uuid[]) to authenticated;

insert into public._functions_before (migration, signature, body) select 3563, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.kl_booking_status(uuid)', 'public.kl_booking_statuses(uuid[])']) x on conflict do nothing;
create or replace function public.kl_booking_status(p_booking uuid) returns text language sql stable security definer set search_path to 'public' as $function$
  select s.status from public._kl_stages(public.auth_tenant_id(), array[p_booking]) s
$function$;
create or replace function public.kl_booking_statuses(p_ids uuid[]) returns table(booking_id uuid, status text, allocated integer, picked integer, at_port integer, returned integer) language sql stable security definer set search_path to 'public' as $function$
  select s.booking_id, s.status, s.boxes, coalesce(x.p, 0), coalesce(x.g, 0), coalesce(x.r, 0)
    from public._kl_stages(public.auth_tenant_id(), p_ids) s
    left join (select q.booking_id, count(*) filter (where q.d ? 'gate_out' or q.back)::int p, count(*) filter (where q.d ? 'gate_in' and not q.d ? 'vessel_sailed' and not q.back)::int g, count(*) filter (where q.back)::int r from public._kl_boxes(public.auth_tenant_id(), p_ids) q group by 1) x on x.booking_id = s.booking_id
   where public.kl_tenant(public.auth_tenant_id()) and (select public.can_read_nvocc())
$function$;

insert into public._functions_before (migration, signature, body) values (3563, '(done)', 'select 1');
