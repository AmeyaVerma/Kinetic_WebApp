-- 007  Customer and agent portal RPCs
-- Screens: P01 customer bookings, P02 customer import booking + DO, P03 agent boxes at my port, P04 agent statement,
--          K21 Approvals > Portal (staff accept)
-- DRAFT. Dry-run locally only.
--
-- Rule from the flow doc: portals never write to a booking. Every portal input is a request in approvals
-- (or booking_requests for a new booking, which the live app already uses). Staff accept it, and only then
-- does the record change. Portal users get data only through these security-definer functions, filtered
-- by portal_party_id() / portal_agent_id(), and the functions never return sell, buy, rebate, profit or cost.

-- Agent statements are visible to the agent only after Admin publishes the month.
alter table public.soa_months add column if not exists published_to_agent_at timestamptz;

-- Request types each portal may raise
create or replace function public.kl_portal_request_allowed(p_kind text, p_type text) returns boolean language sql immutable as $$
  select case p_kind
    when 'customer' then p_type in ('si','vgm','bl_approve','bl_change','waiver','do_request','payment_proof')
    when 'agent'    then p_type in ('gate_event','survey','soa_dispute','soa_confirm','hbl_change','do_request')
    else false end $$;

-- ---------------------------------------------------------------------------
-- 1. Generic request (SI, VGM, BL approve/change, waiver, DO request, payment proof, gate move, dispute ...)
-- ---------------------------------------------------------------------------
create or replace function public.kl_portal_request(p_type text, p_booking uuid, p_payload jsonb)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_kind text := public.portal_kind(); v_ref text; v_id uuid;
begin
  if v_kind is null then raise exception 'Portal users only' using errcode = '42501'; end if;
  if not public.kl_portal_request_allowed(v_kind, p_type) then raise exception 'Request type % is not open to % portal', p_type, v_kind; end if;
  if p_booking is not null and not public.portal_can_see_booking(p_booking) then raise exception 'Booking not found' using errcode = '42501'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then raise exception 'Payload must be an object'; end if;
  if pg_column_size(p_payload) > 200000 then raise exception 'Request too large; upload files to storage and send the path'; end if;
  select booking_ref into v_ref from public.bookings where id = p_booking;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, requested_by_user, payload)
  values (public.auth_tenant_id(), 'portal_' || p_type, coalesce(p_booking::text, gen_random_uuid()::text), p_booking, v_ref,
          initcap(replace(p_type, '_', ' ')) || ' from ' || v_kind || ' portal' || coalesce(' on ' || v_ref, ''),
          'portal:' || v_kind, auth.uid(),
          p_payload || jsonb_build_object('portal_kind', v_kind, 'party_id', public.portal_party_id(), 'agent_id', public.portal_agent_id()))
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.kl_portal_request(text, uuid, jsonb) to authenticated;

-- New booking request: the live booking_requests table and its RLS already allow a portal insert.
create or replace function public.kl_portal_request_booking(p_payload jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  if public.portal_kind() is null then raise exception 'Portal users only' using errcode = '42501'; end if;
  insert into public.booking_requests (tenant_id, requested_by_user, party_id, agent_id, status, payload, created_at)
  values (public.auth_tenant_id(), auth.uid(), public.portal_party_id(), public.portal_agent_id(), 'Submitted', p_payload, now())
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.kl_portal_request_booking(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Customer portal reads
-- ---------------------------------------------------------------------------
create or replace function public.kl_customer_my_bookings()
returns table (booking_id uuid, booking_ref text, direction text, pol text, pod text, etd timestamptz, eta timestamptz,
               status text, boxes integer, open_requests integer)
language sql stable security definer set search_path to 'public' as $$
  select b.id, b.booking_ref, b.direction, b.pol, b.pod, b.etd, b.eta, public.kl_booking_status(b.id),
         (select count(*) from public.booking_containers bc where bc.booking_id = b.id and bc.release_reason is distinct from 'swapped')::int,
         (select count(*) from public.approvals a where a.booking_id = b.id and a.status = 'Pending' and a.requested_by_user = auth.uid())::int
    from public.bookings b
   where public.portal_kind() = 'customer'
     and b.tenant_id = public.auth_tenant_id()
     and b.booking_party_id = public.portal_party_id()::text
     and not b.voided
   order by b.created_at desc $$;
grant execute on function public.kl_customer_my_bookings() to authenticated;

-- Free days per box with the customer's own first chargeable rate (it is printed on their CRO). No other money.
create or replace function public.kl_customer_box_clock(p_booking uuid)
returns table (container_no text, size_group text, clock_start date, days_used integer, free_days integer, free_left integer,
               first_charge_date date, rate_from_first_charge numeric, currency text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.portal_kind() is distinct from 'customer' or not public.portal_can_see_booking(p_booking) then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  return query
  select k.container_no, k.size_group, k.clock_start, k.days_used, k.free_days, k.free_left, k.first_charge_date,
         (select case when k.size_group like '40%' or k.size_group like '45%' then s.rate_40 else s.rate_20 end
            from public.dnd_tariff_slabs s where s.tariff_id = k.tariff_id
             and s.from_day <= greatest(1, k.free_days - k.slab_base_days + 1)
             and (s.to_day is null or s.to_day >= greatest(1, k.free_days - k.slab_base_days + 1))
           order by s.from_day desc limit 1),
         (select t.currency from public.dnd_tariffs t where t.id = k.tariff_id)
    from public.kl_box_clock(p_booking) k;
end $$;
grant execute on function public.kl_customer_box_clock(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Agent portal reads
-- ---------------------------------------------------------------------------
create or replace function public.kl_agent_boxes_at_my_port()
returns table (container_no text, size_group text, fleet_status text, fleet_group text, port text, booking_ref text,
               last_event text, last_event_at timestamptz, days_since_last_move integer)
language sql stable security definer set search_path to 'public' as $$
  select c.container_no, public.kl_size_group(c.size, c.container_type), c.fleet_status, public.kl_fleet_group(c.fleet_status),
         c.current_port, b.booking_ref,
         (select e.event from public.container_events e where e.container_id = c.id and e.cancelled_at is null order by e.event_at desc limit 1),
         c.last_event_at, (current_date - c.last_event_at::date)::int
    from public.containers c
    left join public.bookings b on b.id = c.current_booking_id
   where public.portal_kind() = 'agent'
     and c.tenant_id = public.auth_tenant_id()
     and (c.current_agent_id = public.portal_agent_id()
          or c.current_port = any (select unnest(a.ports_covered) from public.agents a where a.id = public.portal_agent_id()))
     and c.fleet_status not in ('off_hire','total_loss')
   order by c.last_event_at nulls last $$;
grant execute on function public.kl_agent_boxes_at_my_port() to authenticated;

-- Gate move reported by the agent: a request; staff accept it in Approvals > Portal (K21)
create or replace function public.kl_agent_report_gate_move(p_container_no text, p_event text, p_event_at timestamptz,
       p_depot_name text default null, p_eir_path text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare c public.containers%rowtype;
begin
  if public.portal_kind() is distinct from 'agent' then raise exception 'Agents only' using errcode = '42501'; end if;
  if p_event not in ('gate_out_depot','gate_in_port','discharge','gate_out_port','gate_in_depot','survey_sound','survey_damaged') then
    raise exception 'Agents can report gate moves and surveys only';
  end if;
  select * into c from public.containers where tenant_id = public.auth_tenant_id()
     and container_no = upper(regexp_replace(p_container_no, '[^A-Za-z0-9]', '', 'g'));
  if not found then raise exception 'Container % is not a Kinetic box', p_container_no; end if;
  if not exists (select 1 from public.kl_agent_boxes_at_my_port() x where x.container_no = c.container_no) then
    raise exception 'Container % is not at your port', c.container_no using errcode = '42501';
  end if;
  return public.kl_portal_request('gate_event', c.current_booking_id,
    jsonb_build_object('container_id', c.id, 'container_no', c.container_no, 'event', p_event, 'event_at', p_event_at,
                       'depot_name', p_depot_name, 'eir_path', p_eir_path, 'note', p_note));
end $$;
grant execute on function public.kl_agent_report_gate_move(text, text, timestamptz, text, text, text) to authenticated;

-- The agent's own statement: only months Admin has published. Lines show the agreed USD amount.
create or replace function public.kl_agent_my_statement(p_month date)
returns table (line_id uuid, line_date date, bl_no text, container_no text, section text, charge text, amount_usd numeric, status text)
language sql stable security definer set search_path to 'public' as $$
  select l.id, l.line_date, l.bl_no, l.container_no, l.section, l.charge, l.agreed_usd, l.status
    from public.soa_lines l join public.soa_months m on m.id = l.month_id
   where public.portal_kind() = 'agent'
     and m.tenant_id = public.auth_tenant_id()
     and m.agent_id = public.portal_agent_id()
     and m.month = date_trunc('month', p_month)::date
     and m.published_to_agent_at is not null
     and l.status <> 'excluded'
   order by l.line_date, l.bl_no $$;
grant execute on function public.kl_agent_my_statement(date) to authenticated;

create or replace function public.kl_agent_dispute_soa_line(p_line uuid, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; l public.soa_lines%rowtype;
begin
  if coalesce(trim(p_note), '') = '' then raise exception 'Say what is wrong with the line'; end if;
  select l2.* into l from public.soa_lines l2 join public.soa_months m on m.id = l2.month_id
   where l2.id = p_line and m.agent_id = public.portal_agent_id() and m.published_to_agent_at is not null and public.portal_kind() = 'agent';
  if not found then raise exception 'Line not found' using errcode = '42501'; end if;
  v_id := public.kl_portal_request('soa_dispute', l.booking_id, jsonb_build_object('soa_line_id', l.id, 'note', p_note));
  update public.soa_lines set status = 'disputed' where id = l.id;
  return v_id;
end $$;
grant execute on function public.kl_agent_dispute_soa_line(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Staff accept or reject a portal request (K21 Approvals > Portal)
--    Gate moves are applied here. Every other type is applied by the app's own form (SI, BL, DO ...)
--    after accept, so the same validation runs as when staff type it.
-- ---------------------------------------------------------------------------
create or replace function public.kl_decide_portal_request(p_approval uuid, p_accept boolean, p_reason text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype;
begin
  if not (public.is_admin() or public.can('kl.portal_requests.use')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into a from public.approvals where id = p_approval and tenant_id = public.auth_tenant_id() for update;
  if not found or a.status <> 'Pending' or a.entity_type not like 'portal\_%' then raise exception 'Request is not pending'; end if;
  if not p_accept and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is needed to reject'; end if;
  if a.entity_type in ('portal_waiver','portal_soa_dispute') and not public.is_admin() then
    raise exception 'Only Admin decides money requests' using errcode = '42501';
  end if;
  if p_accept and a.entity_type = 'portal_gate_event' then
    insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, agent_id, source, note)
    values (a.tenant_id, (a.payload->>'container_id')::uuid, a.payload->>'event', (a.payload->>'event_at')::timestamptz,
            a.booking_id, (a.payload->>'agent_id')::uuid, 'agent_portal',
            concat_ws(' · ', a.payload->>'depot_name', a.payload->>'note', 'EIR ' || (a.payload->>'eir_path')));
  end if;
  if not p_accept and a.entity_type = 'portal_soa_dispute' then
    update public.soa_lines set status = 'open' where id = (a.payload->>'soa_line_id')::uuid;
  end if;
  update public.approvals set status = case when p_accept then 'Approved' else 'Rejected' end,
         decided_by = auth.uid()::text, decided_at = now(), reject_reason = case when p_accept then null else p_reason end
   where id = a.id;
end $$;
grant execute on function public.kl_decide_portal_request(uuid, boolean, text) to authenticated;
