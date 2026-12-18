-- 1400 (18 Dec, Kinetic sweep item 28, APPLIED 18 Dec 2026 ~11:45 PM IST, proof: all 26 closed Kinetic NVOCC bookings read Closed): a Kinetic NVOCC booking reads "Closed" once its Lifecycle
-- "Close" step (booking_milestones key lc_close) has a date. Until now kl_booking_status never produced Closed (1004 left it to P6),
-- so a closed booking still showed an open status and next step. Cancelled still wins over Closed; Closed wins over Hold.
-- Everything else is 1004's definition unchanged. Before applying, check the live definition still matches 1004
-- (select pg_get_functiondef('public.kl_booking_status(uuid)'::regprocedure)); if it was changed since, merge by hand.
-- kl_booking_statuses, the portal RPCs (1010) and Home read this function, so they all pick up Closed.
-- Undo: 1400_undo.sql puts 1004's definition back.

create or replace function public.kl_booking_status(p_booking uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  with b as (select id, cancelled, voided, hold_reason from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id()),
  boxes as (
    select bc.container_id, bc.released_at, bc.release_reason,
           (select e.to_status from public.container_events e
             where e.container_id = bc.container_id and e.booking_id = bc.booking_id and e.cancelled_at is null
             order by e.event_at desc, e.created_at desc limit 1) as st
      from public.booking_containers bc
     where bc.booking_id = p_booking and bc.picked_at is not null
       and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')),
  agg as (
    select count(*) n,
           count(*) filter (where st = 'full_in') at_port,
           count(*) filter (where st in ('on_vessel', 'in_transshipment')) sailing,
           count(*) filter (where st = 'discharged') arrived,
           count(*) filter (where st = 'full_out') delivered,
           count(*) filter (where released_at is not null) back
      from boxes),
  hbl as (
    select coalesce(bool_or(lifecycle in ('Approved', 'Released')), false) approved, coalesce(bool_or(lifecycle = 'Released'), false) released
      from public.bls where booking_id = p_booking and role = 'House' and status <> 'Cancelled')
  select case
    when b.cancelled or coalesce(b.voided, false) then 'Cancelled'
    when exists (select 1 from public.booking_milestones m
                  where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null) then 'Closed'
    when b.hold_reason is not null then 'Hold'
    when a.n = 0 and exists (select 1 from public.cro_documents c where c.booking_id = b.id and c.status = 'Issued' and c.voided_at is null) then 'CRO issued'
    when a.n = 0 then 'Booked'
    when a.back = a.n then 'Empty returned'
    when a.delivered > 0 then 'Delivered'
    when a.arrived > 0 then 'Arrived'
    when a.sailing > 0 and h.released then 'BL released'
    when a.sailing > 0 then 'Sailed'
    when a.at_port = a.n and h.approved then 'BL approved'
    when a.at_port = a.n then 'Gated in'
    else 'Empty out' end
  from b, agg a, hbl h $$;

revoke all on function public.kl_booking_status(uuid) from public, anon;
grant execute on function public.kl_booking_status(uuid) to authenticated;
