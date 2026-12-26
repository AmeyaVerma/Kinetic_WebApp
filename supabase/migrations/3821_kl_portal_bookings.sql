-- A second run stops here and changes nothing; 3821_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3821 and signature = '(done)') then raise exception '3821 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3821 (docs/KINETIC_PORTAL_RULES.md, 26 Dec 2026): what a customer sees of a Kinetic NVOCC booking: the list, the booking, the boxes with their free days, and the customer sheet. After 3820.
-- Only their own bookings as booking party. The list has bookings since the portal started plus older open ones; an older closed one opens by its number.
-- Never returned: the MBL number, the line's booking number, the agent, any cost, rate or amount, the text of a hold, our own DO checks.
insert into public._functions_before (migration, signature, body)
select 3821, 'public.' || p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('_kl_portal_rows', '_kl_portal_booking', '_kl_portal_boxes', '_kl_portal_sheet') on conflict do nothing;

create or replace function public._kl_portal_do_sent(p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.kl_portal_docs d where d.booking_id = p_booking and d.slot = 'DO' and d.withdrawn_at is null) $$;

create or replace function public._kl_portal_rows()
returns table(id uuid, ref text, direction text, mode text, customer_reference text, origin text, port_of_loading text, destination text, fpod text, etd date, eta date, workflow_status text, lc_stage text, lc_closed boolean,
              on_hold boolean, do_issued boolean, hbl_no text, container_type text, number_of_containers text, created_at timestamptz, hbl_draft_waiting boolean, hold_line text, kind text, status_text text)
language sql stable security definer set search_path to 'public' as $$
  with mine as materialized (select array(select public._kl_portal_mine()) ids),
  st as materialized (select s.* from mine, public._kl_stages(public.auth_tenant_id(), mine.ids) s where cardinality(mine.ids) > 0)
  select b.id, b.booking_ref, b.direction, 'NVOCC', nullif(btrim(b.customer_reference), ''), nullif(btrim(b.port_of_receipt), ''), b.pol, b.pod, nullif(btrim(b.final_place_of_discharge), ''), public.kl_local_date(b.etd), public.kl_local_date(b.eta),
         s.status, null::text, s.closed, s.held and s.status = 'Hold', public._kl_portal_do_sent(b.id),
         (select l.bl_number from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status <> 'Cancelled' order by l.created_at desc limit 1),
         b.container_type, coalesce(nullif(s.boxes, 0), b.container_qty)::text, b.created_at,
         exists (select 1 from public._kl_portal_drafts() d where d.booking_ref = b.booking_ref and d.can_answer),
         case when s.held and s.status = 'Hold' then public._portal_hold_line(b.hold_reason) end, 'nvocc', s.status
    from st s join public.bookings b on b.id = s.booking_id
   where (not s.closed and s.status <> 'Cancelled') or (b.created_at at time zone 'Asia/Kolkata')::date >= (select t.portal_since from public.tenants t where t.id = b.tenant_id)
   order by b.created_at desc $$;

-- one line per container. Free days only when they are agreed or checked: a number the form filled in is not told to a customer
create or replace function public._kl_portal_box_days(p_booking uuid)
returns table(container_no text, size_type text, started_on date, ended_on date, free_days integer, free_ends_on date, days_used integer, days_left integer, over_days integer)
language sql stable security definer set search_path to 'public' as $$
  select k.container_no, k.size_group, k.clock_start, k.clock_end, case when z.ok then k.free_days end, case when z.ok then k.first_charge_date - 1 end, k.days_used,
         case when z.ok then (k.first_charge_date - 1) - coalesce(k.clock_end, public.kl_local_date(now())) end, case when z.ok and k.clock_start is not null then k.chargeable_days end
    from public._kl_box_clock(p_booking) k cross join lateral (select public._kl_free_ok(p_booking, k.container_id) and k.free_days is not null ok) z $$;

create or replace function public._kl_portal_boxes()
returns table(ref text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date, days_used integer, days_left integer, over_days integer, amount numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $$
  select r.ref, x.container_no, x.size_type, x.started_on, x.ended_on, x.free_days, x.free_ends_on, x.days_used, x.days_left, x.over_days, null::numeric, null::text, v.risk, v.rank
    from public._kl_portal_rows() r cross join lateral public._kl_portal_box_days(r.id) x
   cross join lateral (select case when x.ended_on is not null then 'Returned' when x.started_on is null then 'Not started' when x.free_ends_on is null then 'No free days set' when x.days_left < 0 then 'Over free time'
                                   when x.days_left <= 1 then 'Ends within 1 day' when x.days_left <= 3 then 'Ends within 3 days' else 'Running' end risk,
                              case when x.ended_on is not null then 7 when x.started_on is null then 6 when x.free_ends_on is null then 5 when x.days_left < 0 then 1 when x.days_left <= 1 then 2 when x.days_left <= 3 then 3 else 4 end rank) v
   where r.status_text <> 'Cancelled' $$;

create or replace function public._kl_portal_booking(p_ref text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; s record;
begin
  select x.* into b from public.bookings x where x.booking_ref = btrim(p_ref) and x.tenant_id = public.auth_tenant_id() and x.id in (select public._kl_portal_mine()) limit 1;
  if not found then return null; end if;
  select * into s from public._kl_stages(b.tenant_id, array[b.id]);
  return jsonb_build_object(
    'id', b.id, 'ref', b.booking_ref, 'direction', b.direction, 'mode', 'NVOCC', 'customer_reference', nullif(btrim(b.customer_reference), ''),
    'origin', nullif(btrim(b.port_of_receipt), ''), 'port_of_loading', b.pol, 'destination', b.pod, 'fpod', nullif(btrim(b.final_place_of_discharge), ''),
    'etd', public.kl_local_date(b.etd), 'eta', public.kl_local_date(b.eta), 'fpod_eta', null, 'workflow_status', s.status, 'lc_stage', null, 'lc_closed', s.closed,
    'on_hold', s.held and s.status = 'Hold', 'hold_line', case when s.held and s.status = 'Hold' then public._portal_hold_line(b.hold_reason) end, 'do_issued', public._kl_portal_do_sent(b.id),
    'hbl_no', (select l.bl_number from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status <> 'Cancelled' order by l.created_at desc limit 1),
    'line_name', nullif(btrim(b.shipping_line), ''), 'vessel_name', b.vessel_name, 'voyage_no', b.voyage_no, 'shipper', b.shipper, 'consignee', b.consignee, 'notify_party', b.notify_party,
    'commodity', coalesce(nullif(btrim(b.commodity), ''), b.cargo_description), 'packages', nullif(b.packages, 0)::text, 'package_type', b.package_type, 'gross_weight_kg', b.gross_weight_kg::text,
    'hbl_draft_waiting', exists (select 1 from public._kl_portal_drafts() d where d.booking_ref = b.booking_ref and d.can_answer),
    'containers', coalesce((select jsonb_agg(jsonb_build_object('container_no', q.container_no, 'size_type', q.size_group, 'seal_no', nullif(btrim(q.seal_no), '')) order by q.container_no) from public._kl_boxes(b.tenant_id, array[b.id]) q), '[]'),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'slot', d.slot, 'version', d.version, 'file_name', d.file_name, 'published_at', d.published_at) order by d.published_at desc) from public._kl_portal_docs() d where d.booking_ref = b.booking_ref), '[]'),
    'kind', 'nvocc', 'status_text', s.status)
    || (select jsonb_build_object('free_days', min(x.free_days), 'free_until', min(x.free_ends_on) filter (where x.ended_on is null)) from public._kl_portal_box_days(b.id) x)
    || public._kl_do_ask_state(b.id, null);
end $$;

create or replace function public._kl_portal_sheet() returns jsonb language sql stable security definer set search_path to 'public' as $$
  with mine as materialized (
    select b.*, r.hbl_no hbl, r.on_hold held, r.hold_line line from public._kl_portal_rows() r join public.bookings b on b.id = r.id where not r.lc_closed and r.status_text <> 'Cancelled'),
  box as (
    select q.booking_id id, count(*)::int n, count(*) filter (where q.back)::int back, min(q.d ->> 'vessel_sailed') sailed,
           jsonb_agg(jsonb_build_object('discharged_on', q.d ->> 'discharge', 'port_out_on', q.d ->> 'delivery', 'fpod_in_on', null, 'fpod_out_on', null, 'cfs_in_on', q.d ->> 'cfs_in', 'cfs_out_on', q.d ->> 'cfs_out',
             'empty_dropoff_on', coalesce(q.d ->> 'empty_return', q.back_on::text), 'empty_pickup_on', q.d ->> 'gate_out', 'gate_in_on', q.d ->> 'gate_in') order by q.container_no) boxes
      from public._kl_boxes(public.auth_tenant_id(), array(select m.id from mine m)) q group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('ref', m.booking_ref, 'type', m.direction, 'country', upper(coalesce(nullif(btrim(p.country), ''), 'Other')), 'booking_no', m.booking_ref, 'hbl_no', m.hbl,
      'containers', nullif(coalesce(b.n, m.container_qty), 0), 'party', case when m.direction = 'Import' then m.shipper else m.consignee end, 'pol', m.pol, 'pod', m.pod, 'fpod', coalesce(nullif(btrim(m.final_place_of_discharge), ''), m.pod),
      'line', nullif(btrim(m.shipping_line), ''), 'vessel', m.vessel_name, 'voyage', m.voyage_no, 'etd', public.kl_local_date(m.etd), 'eta', public.kl_local_date(m.eta), 'on_hold', m.held, 'hold_line', m.line, 'remark', null,
      'ticks', case when z.sailed is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('code', case when m.direction = 'Import' then 'imp_on_board' else 'exp_sailed' end, 'on', z.sailed)) end, 'boxes', coalesce(b.boxes, '[]'))
      order by public.kl_local_date(m.etd) nulls last, m.booking_ref), '[]')
    from mine m left join box b on b.id = m.id
   cross join lateral (select least(b.sailed::date, case when m.shipped_on_board <= public.kl_local_date(now()) then m.shipped_on_board end) sailed) z
   cross join lateral (select case when m.direction = 'Import' then m.pol else m.pod end port) o
    left join lateral (select q.country from (select 'India' country, 0 rank, null::timestamptz made where exists (select 1 from public.kl_own_ports w where w.tenant_id = m.tenant_id and w.code like 'IN%' and public._kl_own_port_is(o.port, w.spellings, w.code))
        union all select s.country, 1, s.created_at from public.sea_ports s where lower(s.name) = lower(btrim(o.port))) q order by q.rank, q.made limit 1) p on true
   -- an import with every empty back is finished, as on the staff sheet
   where not (m.direction = 'Import' and coalesce(b.back, 0) > 0 and b.back >= greatest(b.n, m.container_qty)) $$;

revoke all on function public._kl_portal_do_sent(uuid), public._kl_portal_box_days(uuid), public._kl_portal_rows(), public._kl_portal_boxes(), public._kl_portal_booking(text), public._kl_portal_sheet() from public, anon, authenticated;
insert into public._functions_before (migration, signature, body) values (3821, '(done)', 'select 1');
notify pgrst, 'reload schema';
