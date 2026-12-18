-- 1010  Kinetic customer and agent portals (P01 to P04) and portal requests on K21 Approvals > Portal
-- Pack reference: 007_portal_rpcs.sql. NOT APPLIED: Siddharth applies it after review.
--
-- Rule from the flow doc: a portal never writes to a booking, a box or a BL. Every portal input is a request in
-- approvals (entity_type portal_*, or booking_request for a new booking). Staff accept it in K21, and only then does
-- the record change. Portal users read data only through these security-definer functions, filtered by
-- portal_party_id() / portal_agent_id(). None of them returns sell, buy, rebate, profit or cost.
--   Customer: their own bookings, their own invoices (the amounts they owe), their boxes' free days and the first
--             detention rate (it is printed on their CRO).
--   Agent:    Kinetic boxes at their port (no money), and their own monthly statement (1009) once Kinetic sent it.
-- Approval payloads never carry amounts: money-looking keys are dropped from what a portal sends.
--
-- Differences from the pack:
--   * The agent statement reads the Kinetic tables of 1009 (kl_settlements), not soa_months / soa_lines, and an agent
--     sees a month once Admin has sent it (status sent, finalised or settled), so no published_to_agent_at column.
--   * Gate moves: a clash with what Kinetic has (wrong status, wrong port) is kept on the request as "not matched";
--     staff accept or reject it. Gate in empty with a condition records the survey too.
--   * Kinetic only: every function checks kl_on() (kl_settings.kinetic_rules). RKS and Fedrex portals are untouched.
-- Pre-check for whole-row reads: no column block and no RLS change on bookings, containers or approvals. Functions
-- below read named columns of bookings only.

begin;

-- ---------------------------------------------------------------------------
-- 1. The request types join the approvals list (same pattern as 1005)
-- ---------------------------------------------------------------------------
do $c$
declare d text;
begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conname = 'approvals_entity_type_check' and conrelid = 'public.approvals'::regclass;
  if d is not null and position('portal_gate_event' in d) = 0 then
    alter table public.approvals drop constraint approvals_entity_type_check;
    execute 'alter table public.approvals add constraint approvals_entity_type_check '
      || replace(d, '''portal_account''::text', '''portal_account''::text, ''portal_si''::text, ''portal_vgm''::text, '
         || '''portal_bl_approve''::text, ''portal_bl_change''::text, ''portal_waiver''::text, ''portal_do_request''::text, '
         || '''portal_payment_proof''::text, ''portal_gate_event''::text, ''portal_survey''::text, ''portal_soa_dispute''::text, '
         || '''portal_soa_confirm''::text, ''portal_hbl_change''::text');
  end if;
end $c$;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- Request types each portal may raise
create or replace function public.kl_portal_request_allowed(p_kind text, p_type text) returns boolean language sql immutable as $$
  select case p_kind
    when 'customer' then p_type in ('si','vgm','bl_approve','bl_change','waiver','do_request','payment_proof')
    when 'agent'    then p_type in ('gate_event','survey','soa_dispute','soa_confirm','hbl_change','do_request')
    else false end $$;

-- Who may sign in to a Kinetic portal: a portal account on a tenant with the Kinetic rules on.
create or replace function public.kl_portal_check(p_kind text default null) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare v_kind text := public.portal_kind();
begin
  if v_kind is null or not public.kl_on() then raise exception 'Portal users only' using errcode = '42501'; end if;
  if p_kind is not null and v_kind <> p_kind then raise exception 'This is for the % portal', p_kind using errcode = '42501'; end if;
  return v_kind;
end $$;

-- Money never travels in a request: drop keys that look like an amount, and keep text short.
create or replace function public.kl_portal_clean(p jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(k, case when jsonb_typeof(v) = 'string' then to_jsonb(left(v #>> '{}', 2000)) else v end), '{}'::jsonb)
    from jsonb_each(coalesce(p, '{}'::jsonb)) as e(k, v)
   where k !~* '(amount|rate|price|sell|buy|total|cost|profit|margin|commission|rebate|tariff|usd|inr)' $$;

-- The agent's ports: ports on the agent record plus the ports of their active agreements (1009).
create or replace function public.kl_portal_agent_ports() returns text[]
language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(distinct lower(trim(p))) filter (where coalesce(trim(p), '') <> ''), '{}')
    from (select unnest(a.ports_covered) p from public.agents a where a.id = public.portal_agent_id() and a.tenant_id = public.auth_tenant_id()
          union all
          select g.port from public.kl_agency_agreements g
           where g.agent_id = public.portal_agent_id() and g.tenant_id = public.auth_tenant_id() and g.status = 'active'
             and g.valid_from <= current_date and (g.valid_to is null or g.valid_to >= current_date)) x $$;

-- Who is signed in (portal header)
create or replace function public.kl_portal_me() returns table (kind text, party_name text, agent_name text, ports text[], agreement_ref text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_kind text := public.kl_portal_check();
begin
  return query
  select v_kind,
         (select p.display_name from public.parties p where p.id = public.portal_party_id()),
         (select a.name from public.agents a where a.id = public.portal_agent_id()),
         case when v_kind = 'agent' then
           (select coalesce(array_agg(x.p order by x.p), '{}') from (select distinct on (lower(trim(q))) trim(q) p
              from (select unnest(a.ports_covered) q from public.agents a where a.id = public.portal_agent_id()
                    union all select g.port from public.kl_agency_agreements g where g.agent_id = public.portal_agent_id() and g.status = 'active'
                      and g.valid_from <= current_date and (g.valid_to is null or g.valid_to >= current_date)) y
             where coalesce(trim(q), '') <> '' order by lower(trim(q)), trim(q)) x)
         else '{}'::text[] end,
         (select g.ref from public.kl_agency_agreements g
           where v_kind = 'agent' and g.agent_id = public.portal_agent_id() and g.tenant_id = public.auth_tenant_id() and g.status = 'active'
             and g.valid_from <= current_date and (g.valid_to is null or g.valid_to >= current_date)
           order by g.valid_from desc limit 1);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Requests (every portal action lands in approvals)
-- ---------------------------------------------------------------------------
create or replace function public.kl_portal_request(p_type text, p_booking uuid, p_payload jsonb, p_entity text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_kind text := public.kl_portal_check(); v_ref text; v_id uuid; v_p jsonb; v_who text;
begin
  if not public.kl_portal_request_allowed(v_kind, p_type) then raise exception 'Request type % is not open to the % portal', p_type, v_kind; end if;
  if p_booking is not null and not public.portal_can_see_booking(p_booking) then raise exception 'Booking not found' using errcode = '42501'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then raise exception 'Payload must be an object'; end if;
  if pg_column_size(p_payload) > 50000 then raise exception 'Request too large; send the file name, not the file'; end if;
  if p_type in ('bl_approve', 'do_request', 'si', 'vgm') and p_booking is not null and exists (
       select 1 from public.approvals a where a.entity_type = 'portal_' || p_type and a.booking_id = p_booking and a.status = 'Pending') then
    raise exception 'This request is already waiting for Kinetic.';
  end if;
  select booking_ref into v_ref from public.bookings where id = p_booking;
  v_p := public.kl_portal_clean(p_payload)
         || jsonb_build_object('portal_kind', v_kind, 'party_id', public.portal_party_id(), 'agent_id', public.portal_agent_id());
  -- the plain name, so the shared approvals guard lets the portal user withdraw their own request
  v_who := coalesce((select name from public.profiles where id = auth.uid()), 'Portal user');
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (public.auth_tenant_id(), 'portal_' || p_type, coalesce(p_entity, p_booking::text, gen_random_uuid()::text), p_booking, v_ref,
          initcap(replace(p_type, '_', ' ')) || ' from the ' || v_kind || ' portal' || coalesce(' on ' || v_ref, '')
            || coalesce(': ' || left(nullif(trim(v_p->>'note'), ''), 160), ''),
          v_who, 'Pending', v_p)
  returning id into v_id;
  return v_id;
end $$;

-- New booking: the live booking_requests table (Admin turns it into a booking with approve_booking_request), plus a
-- booking_request approval so it shows on K21 Approvals > Portal.
create or replace function public.kl_portal_request_booking(p_payload jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_kind text := public.kl_portal_check(); v_id uuid; v_p jsonb := public.kl_portal_clean(p_payload);
begin
  if coalesce(trim(v_p->>'pol'), '') = '' or coalesce(trim(v_p->>'pod'), '') = '' then raise exception 'Choose the load port and the discharge port.'; end if;
  if coalesce(nullif(v_p->>'containerQty', '')::int, 0) < 1 then raise exception 'Say how many boxes.'; end if;
  if coalesce(trim(v_p->>'commodity'), '') = '' then raise exception 'Say what the cargo is.'; end if;
  -- the fields approve_booking_request reads: packages is required on a booking, the gross weight is boxes x weight per box
  v_p := v_p || jsonb_build_object('module', 'nvocc', 'packages', coalesce(nullif(v_p->>'packages', ''), '0'),
                                   'grossWeightKg', coalesce(nullif(v_p->>'grossWeightKg', ''),
                                     ((nullif(v_p->>'weightPerBoxKg', '')::numeric) * (v_p->>'containerQty')::int)::text));
  insert into public.booking_requests (tenant_id, requested_by_user, party_id, agent_id, status, payload, created_at)
  values (public.auth_tenant_id(), auth.uid(), public.portal_party_id(), public.portal_agent_id(), 'Submitted', v_p, now())
  returning id into v_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (public.auth_tenant_id(), 'booking_request', v_id::text, null,
          'Booking request from the ' || v_kind || ' portal: ' || coalesce(v_p->>'containerQty', '?') || ' x ' || coalesce(v_p->>'containerType', 'box')
            || ', ' || (v_p->>'pol') || ' to ' || (v_p->>'pod'),
          coalesce((select name from public.profiles where id = auth.uid()), 'Portal user'), 'Pending',
          jsonb_build_object('bookingRequestId', v_id, 'kl_portal', true, 'portal_kind', v_kind));
  return v_id;
end $$;

-- A booking request decided on the Requests page closes its K21 row too (Kinetic only).
create or replace function public.kl_close_booking_request_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.kl_tenant(new.tenant_id) and new.status in ('Approved', 'Rejected') and old.status is distinct from new.status then
    update public.approvals set status = new.status, decided_by = coalesce(new.decided_by, decided_by), decided_at = coalesce(new.decided_at, now()),
           reject_reason = case when new.status = 'Rejected' then coalesce(new.reject_reason, 'Rejected') end
     where entity_type = 'booking_request' and entity_id = new.id::text and status = 'Pending';
  end if;
  return new;
end $$;
drop trigger if exists kl_close_booking_request_approval on public.booking_requests;
create trigger kl_close_booking_request_approval after update of status on public.booking_requests
  for each row execute function public.kl_close_booking_request_approval();

-- What I asked for (both portals)
create or replace function public.kl_portal_my_requests()
returns table (id uuid, type text, booking_ref text, summary text, status text, reject_reason text, requested_at timestamptz,
               decided_at timestamptz, payload jsonb)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check();
  return query
  select a.id, case when a.entity_type = 'booking_request' then 'booking' else substr(a.entity_type, 8) end, a.entity_ref, a.summary,
         a.status, a.reject_reason, a.requested_at, a.decided_at, a.payload - 'party_id' - 'agent_id'
    from public.approvals a
   where a.tenant_id = public.auth_tenant_id() and a.requested_by_user = auth.uid()
     and (a.entity_type like 'portal\_%' or a.entity_type = 'booking_request')
   order by a.requested_at desc
   limit 300;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Customer portal (P01, P02)
-- ---------------------------------------------------------------------------
create or replace function public.kl_portal_box_summary(p_booking uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select string_agg(n || ' x ' || sg, ', ' order by sg)
    from (select coalesce(bc.size_group, '?') sg, count(*) n from public.booking_containers bc
           where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated') group by 1) x $$;

create or replace function public.kl_customer_my_bookings()
returns table (booking_id uuid, booking_ref text, direction text, pol text, pod text, etd date, eta date, status text,
               boxes text, box_count integer, next_step text, open_requests integer)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('customer');
  return query
  with b as (
    select x.id, x.booking_ref, x.direction, x.pol, x.pod, x.etd::date etd, x.eta::date eta, x.container_qty, x.container_type, x.created_at
      from public.bookings x
     where x.tenant_id = public.auth_tenant_id() and x.module = 'nvocc' and x.booking_party_id = public.portal_party_id()::text
       and not coalesce(x.voided, false) and not coalesce(x.is_test, false)),
  s as (select b.*, public.kl_booking_status(b.id) st from b)
  select s.id, s.booking_ref, s.direction, s.pol, s.pod, s.etd, s.eta, s.st,
         coalesce(public.kl_portal_box_summary(s.id), nullif(concat_ws(' x ', s.container_qty::text, s.container_type), '')),
         (select count(*)::int from public.booking_containers bc where bc.booking_id = s.id and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')),
         case
           when s.st = 'Cancelled' then null
           when exists (select 1 from public.bls l where l.booking_id = s.id and l.role = 'House' and l.status <> 'Cancelled' and l.lifecycle = 'Awaiting approval')
            and not exists (select 1 from public.approvals a where a.booking_id = s.id and a.entity_type = 'portal_bl_approve' and a.status = 'Pending')
             then 'approve_hbl'
           when s.direction = 'Import' and s.st in ('Arrived', 'BL released', 'Sailed')
            and not exists (select 1 from public.kl_delivery_orders d where d.booking_id = s.id and d.voided_at is null) then
             case when exists (select 1 from public.invoices i where i.booking_id = s.id and i.type = 'AR' and i.deleted_at is null
                                and coalesce(i.status, '') <> 'Cancelled' and i.cancelled_at is null and i.doc_kind = 'Tax Invoice'
                                and i.paid_at is null and coalesce(i.status, '') <> 'Paid' and coalesce(i.zoho_status, '') <> 'Paid'
                                and (i.locked_at is not null or coalesce(i.published_to_portal, false)))
                  then 'pay_for_do'
                  when not exists (select 1 from public.approvals a where a.booking_id = s.id and a.entity_type = 'portal_do_request' and a.status = 'Pending')
                  then 'request_do' end
         end,
         (select count(*)::int from public.approvals a where a.booking_id = s.id and a.status = 'Pending' and a.requested_by_user = auth.uid())
    from s
   order by s.created_at desc;
end $$;

-- One booking for P02: header, HBL, DO (no money)
create or replace function public.kl_customer_booking(p_booking uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare r jsonb;
begin
  perform public.kl_portal_check('customer');
  if not public.portal_can_see_booking(p_booking) then raise exception 'Booking not found' using errcode = '42501'; end if;
  select jsonb_build_object(
           'id', b.id, 'booking_ref', b.booking_ref, 'direction', b.direction, 'pol', b.pol, 'pod', b.pod,
           'vessel', b.vessel_name, 'voyage', b.voyage_no, 'etd', b.etd::date, 'eta', b.eta::date,
           'status', public.kl_booking_status(b.id), 'boxes', public.kl_portal_box_summary(b.id),
           'return_depot', (select d.name || coalesce(', ' || d.city, '') from public.empty_depots d where d.id = coalesce(b.return_depot_id, b.depot_id)),
           'hbl', (select jsonb_build_object('id', l.id, 'number', l.bl_number, 'lifecycle', l.lifecycle, 'status', l.status, 'type', l.bl_type)
                     from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status <> 'Cancelled' order by l.created_at desc limit 1),
           'do', (select jsonb_build_object('number', d.do_no, 'deliver_to', d.deliver_to, 'valid_till', d.valid_till, 'boxes', d.boxes, 'issued_at', d.issued_at)
                    from public.kl_delivery_orders d where d.booking_id = b.id and d.voided_at is null limit 1),
           'do_problem', case when b.direction = 'Import' then public.kl_do_problem(b.id) end,
           'do_requested', exists (select 1 from public.approvals a where a.booking_id = b.id and a.entity_type = 'portal_do_request' and a.status = 'Pending'),
           'hbl_approve_pending', exists (select 1 from public.approvals a where a.booking_id = b.id and a.entity_type = 'portal_bl_approve' and a.status = 'Pending'))
    into r
    from public.bookings b where b.id = p_booking;
  return r;
end $$;

-- The customer's own invoices (their amounts to pay). Only invoices Kinetic has issued (locked or published).
create or replace function public.kl_customer_invoices(p_booking uuid default null)
returns table (invoice_id uuid, booking_id uuid, booking_ref text, number text, kind text, invoice_date date, due_date date,
               total numeric, currency text, status text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('customer');
  return query
  select i.id, b.id, b.booking_ref, coalesce(i.erp_ref, i.invoice_no, i.zoho_invoice_number), i.doc_kind, i.invoice_date, i.due_date,
         coalesce(i.grand_total, i.total_inr), coalesce(i.currency, 'INR'),
         case when i.cancelled_at is not null or i.status = 'Cancelled' then 'Cancelled'
              when i.paid_at is not null or i.status = 'Paid' or coalesce(i.zoho_status, '') = 'Paid' then 'Paid'
              when i.doc_kind = 'Proforma' and exists (select 1 from public.invoices t where t.booking_id = i.booking_id and t.type = 'AR'
                     and t.doc_kind = 'Tax Invoice' and t.deleted_at is null and t.cancelled_at is null and t.created_at > i.created_at) then 'Replaced'
              else 'Unpaid' end
    from public.invoices i join public.bookings b on b.id = i.booking_id
   where i.tenant_id = public.auth_tenant_id() and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false)
     and (i.locked_at is not null or coalesce(i.published_to_portal, false))
     and b.module = 'nvocc' and b.booking_party_id = public.portal_party_id()::text
     and (p_booking is null or b.id = p_booking)
   order by i.invoice_date desc nulls last, i.created_at desc;
end $$;

-- Free days per box with the customer's own first chargeable rate (it is printed on their CRO). No other money.
create or replace function public.kl_customer_box_clock(p_booking uuid)
returns table (container_no text, size_group text, clock_start date, clock_end date, days_used integer, free_days integer,
               free_left integer, first_charge_date date, rate_from_first_charge numeric, currency text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('customer');
  if not public.portal_can_see_booking(p_booking) then raise exception 'Booking not found' using errcode = '42501'; end if;
  return query
  select k.container_no, k.size_group, k.clock_start, k.clock_end, k.days_used, k.free_days, k.free_left, k.first_charge_date,
         (select case when k.size_group like '40%' or k.size_group like '45%' then s.rate_40 else s.rate_20 end
            from public.dnd_tariff_slabs s where s.tariff_id = k.tariff_id
             and s.from_day <= greatest(1, k.free_days - k.slab_base_days + 1)
             and (s.to_day is null or s.to_day >= greatest(1, k.free_days - k.slab_base_days + 1))
           order by s.from_day desc limit 1),
         (select t.currency from public.dnd_tariffs t where t.id = k.tariff_id)
    from public.kl_box_clock(p_booking) k;
end $$;

-- Boxes with me: every box on my bookings whose clock is running (out and not back yet). Days only.
create or replace function public.kl_customer_boxes_with_me()
returns table (booking_id uuid, booking_ref text, container_no text, size_group text, clock_start date, free_left integer, first_charge_date date)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('customer');
  return query
  select b.id, b.booking_ref, k.container_no, k.size_group, k.clock_start, k.free_left, k.first_charge_date
    from public.bookings b cross join lateral public.kl_box_clock(b.id) k
   where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and b.booking_party_id = public.portal_party_id()::text
     and not coalesce(b.voided, false) and not coalesce(b.cancelled, false)
     and k.clock_start is not null and k.clock_end is null
   order by k.free_left, b.booking_ref;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Agent portal (P03, P04)
-- ---------------------------------------------------------------------------
-- Kinetic boxes at my port: held by me, sitting at one of my ports, or on a booking discharging at my port / for which
-- I am the POD agent. No money.
create or replace function public.kl_agent_boxes_at_my_port()
returns table (container_id uuid, container_no text, size_group text, fleet_status text, fleet_group text, port text,
               booking_id uuid, booking_ref text, consignee text, last_event text, last_event_at timestamptz,
               free_left integer, move_pending boolean, move_not_matched boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ports text[];
begin
  perform public.kl_portal_check('agent');
  v_ports := public.kl_portal_agent_ports();
  return query
  with c as (
    select x.id, x.container_no, public.kl_size_group(x.size, x.container_type) sg, x.fleet_status, x.current_port, x.current_booking_id, x.last_event_at
      from public.containers x
      left join public.bookings b2 on b2.id = x.current_booking_id
     where x.tenant_id = public.auth_tenant_id()
       and coalesce(x.fleet_status, '') not in ('off_hire', 'total_loss', 'new', '')
       and (x.current_agent_id = public.portal_agent_id()
            or lower(trim(coalesce(x.current_port, ''))) = any (v_ports)
            or b2.pod_agent_id = public.portal_agent_id()
            or (b2.id is not null and lower(trim(coalesce(b2.pod, ''))) = any (v_ports))))
  select c.id, c.container_no, c.sg, c.fleet_status, public.kl_fleet_group(c.fleet_status), c.current_port,
         b.id, b.booking_ref, split_part(coalesce(b.consignee, ''), E'\n', 1),
         (select e.event from public.container_events e where e.container_id = c.id and e.cancelled_at is null order by e.event_at desc limit 1),
         c.last_event_at,
         case when b.id is not null and public.portal_can_see_booking(b.id) and b.module = 'nvocc' then
           (select k.free_left - k.chargeable_days from public.kl_box_clock(b.id) k where k.container_id = c.id) end,
         exists (select 1 from public.approvals a where a.entity_type = 'portal_gate_event' and a.status = 'Pending'
                   and a.tenant_id = public.auth_tenant_id() and a.payload->>'container_id' = c.id::text),
         exists (select 1 from public.approvals a where a.entity_type = 'portal_gate_event' and a.status = 'Rejected'
                   and a.tenant_id = public.auth_tenant_id() and a.payload->>'container_id' = c.id::text
                   and a.payload->>'agent_id' = public.portal_agent_id()::text
                   and a.decided_at > coalesce(c.last_event_at, '-infinity'::timestamptz))
    from c left join public.bookings b on b.id = c.current_booking_id
   order by c.last_event_at desc nulls last;
end $$;

-- Gate move reported by the agent: a request; staff accept it in K21. A clash is kept as "not matched".
create or replace function public.kl_agent_report_gate_move(p_container_no text, p_event text, p_event_at timestamptz,
       p_depot_name text default null, p_condition text default null, p_eir_name text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_no text := upper(regexp_replace(coalesce(p_container_no, ''), '[^A-Za-z0-9]', '', 'g')); r record; v_clash text;
begin
  perform public.kl_portal_check('agent');
  if p_event not in ('gate_out_depot', 'gate_in_port', 'discharge', 'gate_out_port', 'gate_in_depot', 'survey_sound', 'survey_damaged') then
    raise exception 'Agents can report gate moves and surveys only';
  end if;
  if p_event_at is null then raise exception 'Type the date and time of the move.'; end if;
  if p_event_at > now() + interval '1 hour' then raise exception 'The move time is in the future.'; end if;
  if p_condition is not null and p_condition not in ('sound', 'damaged') then raise exception 'Condition is sound or damaged.'; end if;
  if p_event = 'gate_in_depot' and coalesce(trim(p_depot_name), '') = '' then raise exception 'Say which depot took the box in.'; end if;
  if p_event in ('gate_in_depot', 'gate_out_port', 'gate_out_depot') and coalesce(trim(p_eir_name), '') = '' then raise exception 'Attach the EIR.'; end if;
  select x.container_id, x.container_no, x.fleet_status, x.port, x.booking_id into r
    from public.kl_agent_boxes_at_my_port() x where x.container_no = v_no;
  if not found then raise exception 'Container % is not a Kinetic box at your port', v_no using errcode = '42501'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'portal_gate_event' and a.status = 'Pending'
               and a.payload->>'container_id' = r.container_id::text and a.payload->>'event' = p_event) then
    raise exception 'This move for % is already waiting for Kinetic.', v_no;
  end if;
  if not exists (select 1 from public.container_status_transitions t where t.event = p_event and t.from_status in (coalesce(r.fleet_status, 'new'), '*')) then
    v_clash := 'Kinetic has the box as ' || replace(coalesce(r.fleet_status, 'new'), '_', ' ');
  elsif exists (select 1 from public.container_events e where e.container_id = r.container_id and e.cancelled_at is null and e.event_at > p_event_at) then
    v_clash := 'A later move is already recorded';
  end if;
  return public.kl_portal_request('gate_event', case when r.booking_id is not null and public.portal_can_see_booking(r.booking_id) then r.booking_id end,
    jsonb_build_object('container_id', r.container_id, 'container_no', v_no, 'event', p_event, 'event_at', p_event_at,
                       'depot_name', nullif(trim(p_depot_name), ''), 'condition', p_condition, 'eir_name', nullif(trim(p_eir_name), ''),
                       'port', r.port, 'note', nullif(trim(p_note), ''), 'not_matched', v_clash),
    r.container_id::text);
end $$;

-- The agent's bookings (for HBL change and DO requests). No money.
create or replace function public.kl_agent_my_bookings()
returns table (booking_id uuid, booking_ref text, direction text, pol text, pod text, etd date, eta date, status text, hbl_no text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  return query
  select b.id, b.booking_ref, b.direction, b.pol, b.pod, b.etd::date, b.eta::date, public.kl_booking_status(b.id),
         coalesce((select l.bl_number from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status <> 'Cancelled' order by l.created_at desc limit 1), b.hbl_no)
    from public.bookings b
   where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and not coalesce(b.voided, false) and not coalesce(b.is_test, false)
     and public.portal_can_see_booking(b.id)
   order by b.created_at desc
   limit 500;
end $$;

-- The agent's own statements (1009): only once Kinetic sent them.
create or replace function public.kl_agent_statements()
returns table (id uuid, ref text, month date, currency text, status text, lines integer, disputed integer, pending integer,
               agent_collected numeric, kinetic_due numeric, agent_due numeric, sent_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  return query
  select s.id, s.ref, s.month, s.currency, s.status,
         count(l.id)::int, count(l.id) filter (where l.agent_says = 'disputed')::int, count(l.id) filter (where l.agent_says = 'pending')::int,
         coalesce(sum(l.agent_collected), 0), coalesce(sum(l.kinetic_due), 0), coalesce(sum(l.agent_due), 0), s.sent_at
    from public.kl_settlements s left join public.kl_settlement_lines l on l.settlement_id = s.id and not l.removed
   where s.tenant_id = public.auth_tenant_id() and s.agent_id = public.portal_agent_id() and s.status in ('sent', 'finalised', 'settled')
   group by s.id
   order by s.month desc;
end $$;

create or replace function public.kl_agent_statement_lines(p_settlement uuid)
returns table (line_id uuid, booking_ref text, side text, kind text, what text, agent_collected numeric, kinetic_due numeric, agent_due numeric,
               agent_says text, dispute_note text, dispute_at timestamptz, admin_reply text, replied_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  if not exists (select 1 from public.kl_settlements s where s.id = p_settlement and s.tenant_id = public.auth_tenant_id()
                   and s.agent_id = public.portal_agent_id() and s.status in ('sent', 'finalised', 'settled')) then
    raise exception 'Statement not found' using errcode = '42501';
  end if;
  return query
  select l.id, b.booking_ref, l.side, l.kind, l.what, l.agent_collected, l.kinetic_due, l.agent_due,
         l.agent_says, l.dispute_note, l.dispute_at, l.admin_reply, l.replied_at
    from public.kl_settlement_lines l left join public.bookings b on b.id = l.booking_id
   where l.settlement_id = p_settlement and not l.removed
   order by b.booking_ref nulls last, l.kind;
end $$;

-- The agent answers a line: agree, or dispute with a reason (a K21 request for Admin). Withdraw a dispute = agree;
-- the open dispute request is closed as withdrawn.
create or replace function public.kl_agent_answer_line(p_line uuid, p_agreed boolean, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  perform public.kl_portal_check('agent');
  select l.id, l.agent_says, l.booking_id, s.ref into r from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
   where l.id = p_line and s.agent_id = public.portal_agent_id() and s.tenant_id = public.auth_tenant_id();
  if not found then raise exception 'Line not found' using errcode = '42501'; end if;
  perform public.kl_settlement_agent_answer(p_line, p_agreed, p_note);
  if p_agreed then
    update public.approvals set status = 'Rejected', reject_reason = 'Withdrawn by the agent'
     where entity_type = 'portal_soa_dispute' and entity_id = p_line::text and status = 'Pending' and requested_by_user = auth.uid();
  elsif not exists (select 1 from public.approvals a where a.entity_type = 'portal_soa_dispute' and a.entity_id = p_line::text and a.status = 'Pending') then
    perform public.kl_portal_request('soa_dispute', null,
      jsonb_build_object('settlement_line_id', p_line, 'statement', r.ref, 'note', trim(p_note)), p_line::text);
  end if;
end $$;

-- Add a note to an open dispute
create or replace function public.kl_agent_dispute_note(p_line uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  if coalesce(trim(p_note), '') = '' then raise exception 'Type the note.'; end if;
  update public.kl_settlement_lines l set dispute_note = concat_ws(E'\n', l.dispute_note, trim(p_note))
    from public.kl_settlements s
   where l.id = p_line and s.id = l.settlement_id and s.agent_id = public.portal_agent_id() and s.tenant_id = public.auth_tenant_id()
     and s.status = 'sent' and l.agent_says = 'disputed';
  if not found then raise exception 'Only an open dispute can take a note.'; end if;
  update public.approvals set payload = payload || jsonb_build_object('note', left(trim(p_note), 2000))
   where entity_type = 'portal_soa_dispute' and entity_id = p_line::text and status = 'Pending';
end $$;

-- Confirm the statement: every line still pending becomes agreed; Kinetic sees it on K21.
create or replace function public.kl_agent_confirm_statement(p_settlement uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record; l record;
begin
  perform public.kl_portal_check('agent');
  select s.id, s.ref, s.status into r from public.kl_settlements s
   where s.id = p_settlement and s.agent_id = public.portal_agent_id() and s.tenant_id = public.auth_tenant_id();
  if not found then raise exception 'Statement not found' using errcode = '42501'; end if;
  if r.status <> 'sent' then raise exception 'This statement is already finalised.'; end if;
  for l in select x.id from public.kl_settlement_lines x where x.settlement_id = p_settlement and not x.removed and x.agent_says = 'pending' loop
    perform public.kl_settlement_agent_answer(l.id, true, null);
  end loop;
  if not exists (select 1 from public.approvals a where a.entity_type = 'portal_soa_confirm' and a.entity_id = p_settlement::text and a.status = 'Pending') then
    perform public.kl_portal_request('soa_confirm', null, jsonb_build_object('settlement_id', p_settlement, 'statement', r.ref,
      'note', case when exists (select 1 from public.kl_settlement_lines x where x.settlement_id = p_settlement and not x.removed and x.agent_says = 'disputed')
                   then 'Confirmed, with disputed lines still open' else 'Confirmed every line' end), p_settlement::text);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Staff accept or reject a portal request (K21 Approvals > Portal)
--    Applied here: gate moves, HBL approval, new booking (Admin), dispute rejection (the reason goes back as Kinetic's reply).
--    Every other type (SI, VGM, BL change, HBL change, DO, payment proof, waiver) is a record: staff do the work on the
--    booking's own screen after accepting, so the same checks run as when staff type it.
-- ---------------------------------------------------------------------------
create or replace function public.kl_decide_portal_request(p_approval uuid, p_accept boolean, p_reason text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_port text; v_depot uuid; v_name text;
begin
  if not public.kl_on() then raise exception 'This is a Kinetic feature.' using errcode = '42501'; end if;
  if not (public.is_admin() or public.can('kl.portal_requests.use')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into a from public.approvals where id = p_approval and tenant_id = public.auth_tenant_id() for update;
  if not found or a.status <> 'Pending' or not (a.entity_type like 'portal\_%' or (a.entity_type = 'booking_request' and a.payload ? 'bookingRequestId')) then
    raise exception 'Request is not pending';
  end if;
  if a.entity_type = 'portal_account' then raise exception 'Portal logins are decided on the login request.'; end if;
  if not p_accept and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is needed to reject'; end if;
  if a.entity_type in ('portal_waiver', 'portal_soa_dispute', 'booking_request') and not public.is_admin() then
    raise exception 'Only Admin decides this request' using errcode = '42501';
  end if;
  if a.entity_type = 'portal_payment_proof' and not public.kl_sees_amounts() then
    raise exception 'Only Admin or Accounts confirm a payment' using errcode = '42501';
  end if;
  v_name := coalesce((select name from public.profiles where id = auth.uid()), 'Staff');

  if p_accept and a.entity_type = 'portal_gate_event' then
    v_port := nullif(a.payload->>'port', '');
    select d.id into v_depot from public.empty_depots d
     where d.tenant_id = a.tenant_id and nullif(a.payload->>'depot_name', '') is not null
       and lower(trim(d.name)) = lower(trim(a.payload->>'depot_name')) limit 1;
    insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, port, depot_id, agent_id, source, note)
    values (a.tenant_id, (a.payload->>'container_id')::uuid, a.payload->>'event', (a.payload->>'event_at')::timestamptz,
            a.booking_id, v_port, v_depot, (a.payload->>'agent_id')::uuid, 'agent_portal',
            concat_ws(' · ', a.payload->>'depot_name', a.payload->>'note', 'EIR ' || (a.payload->>'eir_name')));
    if a.payload->>'event' = 'gate_in_depot' and a.payload->>'condition' in ('sound', 'damaged') then
      insert into public.container_events (tenant_id, container_id, event, event_at, port, depot_id, agent_id, source, note)
      values (a.tenant_id, (a.payload->>'container_id')::uuid, 'survey_' || (a.payload->>'condition'),
              (a.payload->>'event_at')::timestamptz + interval '1 second', v_port, v_depot, (a.payload->>'agent_id')::uuid, 'agent_portal',
              'Condition reported by the agent at gate-in');
    end if;
  end if;

  if p_accept and a.entity_type = 'portal_bl_approve' then
    update public.bls set lifecycle = 'Approved'
     where booking_id = a.booking_id and role = 'House' and status <> 'Cancelled' and lifecycle = 'Awaiting approval'
       and (nullif(a.payload->>'bl_id', '') is null or id = (a.payload->>'bl_id')::uuid);
  end if;

  if a.entity_type = 'booking_request' then
    if p_accept then
      perform public.approve_booking_request((a.payload->>'bookingRequestId')::uuid, v_name);   -- closes this row through the trigger
    else
      update public.booking_requests set status = 'Rejected', reject_reason = trim(p_reason), decided_by = v_name, decided_at = now()
       where id = (a.payload->>'bookingRequestId')::uuid and status in ('Submitted', 'Under review');
    end if;
    select * into a from public.approvals where id = p_approval;
    if a.status <> 'Pending' then return; end if;
  end if;

  if not p_accept and a.entity_type = 'portal_soa_dispute' then
    update public.kl_settlement_lines l set admin_reply = trim(p_reason), replied_at = now()
      from public.kl_settlements s
     where l.id = (a.payload->>'settlement_line_id')::uuid and s.id = l.settlement_id and s.status = 'sent' and l.agent_says = 'disputed';
  end if;

  update public.approvals set status = case when p_accept then 'Approved' else 'Rejected' end,
         decided_at = now(), reject_reason = case when p_accept then null else trim(p_reason) end
   where id = a.id;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'kl_portal_check(text)', 'kl_portal_agent_ports()', 'kl_portal_me()', 'kl_portal_request(text, uuid, jsonb, text)',
    'kl_portal_request_booking(jsonb)', 'kl_portal_my_requests()', 'kl_portal_box_summary(uuid)', 'kl_customer_my_bookings()',
    'kl_customer_booking(uuid)', 'kl_customer_invoices(uuid)', 'kl_customer_box_clock(uuid)', 'kl_customer_boxes_with_me()',
    'kl_agent_boxes_at_my_port()', 'kl_agent_report_gate_move(text, text, timestamptz, text, text, text, text)', 'kl_agent_my_bookings()',
    'kl_agent_statements()', 'kl_agent_statement_lines(uuid)', 'kl_agent_answer_line(uuid, boolean, text)', 'kl_agent_dispute_note(uuid, text)',
    'kl_agent_confirm_statement(uuid)', 'kl_decide_portal_request(uuid, boolean, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.kl_close_booking_request_approval() from public, anon, authenticated;
end $$;

commit;
