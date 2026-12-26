-- A second run stops here and changes nothing; 3565_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3565 and signature = '(done)') then raise exception '3565 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3565 Kinetic NVOCC: the list behind MNR (F47, F49, F51, F172, F174, F183). Every box of every open booking, with BOTH last days: the customer's (our free days) and the
-- line's (its free days to us), whether the customer's days were checked, the Customs hold and the gate slip. No amounts. Reuses 3140 by hand; unlike 3140 a
-- missing gate slip (EIR) is shown as missing, and bookings whose boxes are all back are kept (folded on the screen) with what is still open.
create or replace function public._kl_mnr_boxes(p_tenant uuid, p_booking uuid default null) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with t as (select public.kl_local_date(now()) d),
  b as materialized (select x.* from public.bookings x where x.tenant_id = p_tenant and x.module = 'nvocc'
        and case when p_booking is not null then x.id = p_booking else not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and not public._kl_closed(x.id) end),
  st as materialized (select * from public._kl_stages(p_tenant, array(select id from b))),
  bx as materialized (select * from public._kl_boxes(p_tenant, array(select id from b))),
  -- the clock only runs once a start date is in, so only those bookings are asked
  cl as materialized (select b.id bid, c.* from b cross join lateral public._kl_box_clock(b.id) c where exists (select 1 from bx where bx.booking_id = b.id and bx.d ?| array['discharge', 'port_in', 'gate_out'])),
  h as materialized (select distinct on (k.booking_id, k.container_id) k.* from public.kl_customs_holds k join b on b.id = k.booking_id where k.status in ('open', 'waiting', 'approved', 'refused') order by k.booking_id, k.container_id, k.held_from desc),
  ei as materialized (select e.booking_id, e.container_id, e.direction from public.kl_gate_eirs e join b on b.id = e.booking_id where e.cancelled_at is null),
  dn as materialized (select o.booking_id, max(public.kl_local_date(o.issued_at)) d from public.kl_delivery_orders o join b on b.id = o.booking_id where o.voided_at is null group by 1)
  select coalesce(jsonb_agg(jsonb_build_object(
      'booking_id', b.id, 'ref', b.booking_ref, 'direction', b.direction, 'customer', b.booking_party_name, 'vessel', nullif(concat_ws(' ', b.vessel_name, b.voyage_no), ''), 'line', nullif(btrim(b.shipping_line), ''),
      'pol', b.pol, 'pod', b.pod, 'final', nullif(btrim(b.final_place_of_discharge), ''), 'hbl_no', b.hbl_no, 'mbl_no', b.mbl_no, 'etd', public.kl_local_date(b.etd), 'eta', coalesce(b.arrival_date, public.kl_local_date(b.eta)), 'legs', coalesce(jsonb_array_length(case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs end), 1),
      'cutoff', public.kl_local_date(coalesce(b.planned_cy_cutoff, b.planned_gate_close)), 'booked', b.container_qty, 'type', b.container_type,
      'closed', st.closed, 'stage_no', st.stage_no, 'stage', st.stage, 'held', st.held, 'ask', st.ask, 'do_on', case when b.direction = 'Import' then coalesce(dn.d, (select public.kl_local_date(m.completed_at) from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_do_released')) end,
      'free_days', case when b.direction = 'Export' then b.free_days_origin else b.free_days_dest end, 'free_checked', public._kl_free_days_checked(b.id), 'free_checked_by', b.free_days_checked_by, 'line_free_days', b.line_free_days,
      'container_id', bx.container_id, 'no', bx.container_no, 'size', bx.size_group, 'seal', bx.seal_no, 'd', coalesce(bx.d, '{}'), 'back', coalesce(bx.back, false), 'back_on', bx.back_on, 'old_erp', coalesce(bx.old_erp, false),
      'start', cl.clock_start, 'stop', cl.clock_end, 'used', cl.days_used, 'box_free', cl.free_days, 'waived', cl.waived_days,
      'last_day', case when cl.clock_start is not null and cl.free_days > 0 then cl.first_charge_date - 1 end,
      'left', case when cl.clock_start is not null and cl.free_days > 0 and not bx.back and cl.clock_end is null then cl.free_days - cl.days_used end,
      'over', case when cl.clock_start is not null and cl.free_days > 0 then cl.chargeable_days end,
      -- the line's clock: the same discharge and empty return, its own number of days, no days taken off
      'line_last_day', case when b.direction = 'Import' and cl.clock_start is not null and b.line_free_days is not null then cl.clock_start + b.line_free_days - 1 end,
      'line_left', case when b.direction = 'Import' and cl.clock_start is not null and b.line_free_days is not null and not bx.back then cl.clock_start + b.line_free_days - 1 - t.d end,
      'customs', case when h.id is not null then jsonb_build_object('id', h.id, 'from', h.held_from, 'to', h.held_to, 'status', h.status, 'by', h.created_by_name, 'file', h.certificate ->> 'name', 'path', h.certificate ->> 'path', 'note', h.note, 'decided_by', h.decided_by_name, 'decision_note', h.decision_note, 'days_off', h.days_off) end,
      'slip', exists (select 1 from ei where ei.booking_id = b.id and ei.container_id = bx.container_id and ei.direction = case when b.direction = 'Import' then 'in' else 'out' end))
      order by b.booking_ref, bx.container_no), '[]')
    from b cross join t join st on st.booking_id = b.id left join bx on bx.booking_id = b.id left join cl on cl.bid = b.id and cl.container_id = bx.container_id
    left join h on h.booking_id = b.id and h.container_id = bx.container_id left join dn on dn.booking_id = b.id
$function$;
revoke all on function public._kl_mnr_boxes(uuid, uuid) from public, anon, authenticated;
create or replace function public.kl_mnr_boxes(p_booking uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if auth.uid() is null or not public.is_staff() or not public.kl_tenant(public.auth_tenant_id()) or not (public.can_read_nvocc() or public.can('kl.dnd.view')) then return '[]'; end if;
  return public._kl_mnr_boxes(public.auth_tenant_id(), p_booking);
end $function$;
revoke all on function public.kl_mnr_boxes(uuid) from public, anon;
grant execute on function public.kl_mnr_boxes(uuid) to authenticated;

insert into public._functions_before (migration, signature, body) values (3565, '(done)', 'select 1');
