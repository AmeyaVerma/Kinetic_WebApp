-- 1016 RKS: no approvals for the booking lifecycle or for things done inside a booking; a closed booking can be changed by an Admin only.
-- Ameya, 14 Dec: "remove all approvals for booking lifecycle and doing things inside a booking" ... "only admin can still edit closed
-- bookings". RKS ONLY (public.is_rks_tenant). Kinetic (its freight bookings included) and Fedrex keep every rule as it is.
--
-- What RKS already had without an approval (0837, 0838, 0839; unchanged here): hold, resume, change of a key booking field for staff with
-- the booking Edit tick, hazardous cargo, HBL change after release (with a reason), invoice release, credit and debit notes, line
-- discounts, invoice identity, mark as paid.
--
-- What this file changes (each still needs the same access tick as before):
--   1. request_booking_close: RKS staff with the "Close booking" tick close the booking at once (the same checks: last lifecycle step
--      ticked and every Tax Invoice / Debit Note paid). Before: it went to an Admin.
--   2. reuse_booking: RKS staff with the "Reuse booking" tick reuse at once (logged in the booking's reuse history with their name).
--      Before: it went to an Admin.
--   3. request_booking_change: on RKS a person without the booking Edit tick is told to ask an Admin for the tick, instead of the
--      change going to Approvals. (Staff with the tick were already applied at once.)
--   4. Closed bookings (guard_closed_booking): on RKS an Admin can change a closed booking directly. Everyone else is refused:
--      "This booking is closed. Only an Admin can change it."
--   5. request_booking_reopen: on RKS only an Admin can open a closed booking for editing (staff can no longer open it themselves or
--      send an edit request to Approvals).
--
-- Not changed: approval_matrix() (no row is added or dropped, so "Hold a booking" and the rest stay), the approvals table, the
-- lifecycle steps that only an Admin ticks (rates, Zoho push, agent SOA, Close shipment: 0835), new master entries added from a
-- booking (usable at once, an Admin approves them afterwards), purchase invoices (the Admin types the USD rate), and the request to
-- cancel or correct a Tax Invoice (request_invoice_change).
-- Nothing in this file runs on live until Ameya says so.

-- 1. Close booking ------------------------------------------------------------------------------------------------------------
create or replace function public.request_booking_close(p_ff uuid, p_note text)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; v_me text; b text[];
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.ff_rules_tenant(s.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.acc_gate('rb.close.use', false) then raise exception 'You do not have access to close a booking. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if s.workflow_status = 'Cancelled' then raise exception 'A cancelled booking is not closed.' using errcode = 'restrict_violation'; end if;
  if s.closed_at is not null then raise exception 'This booking is already closed.' using errcode = 'restrict_violation'; end if;
  b := public.booking_close_blockers(p_ff);
  if array_length(b, 1) > 0 then raise exception 'This booking cannot close yet: %.', array_to_string(b, '; ') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.auth_role() = 'admin' or public.is_rks_tenant(s.tenant_id) then  -- 1016: no close approval on RKS
    perform public._close_booking(p_ff, coalesce(v_me, case when public.auth_role() = 'admin' then 'Admin' else 'Staff' end), p_note);
    return 'closed';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'booking_close' and entity_id = p_ff::text and status = 'Pending') then
    raise exception 'A close request for this booking is already waiting for an Admin.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (s.tenant_id, 'booking_close', p_ff::text, null, s.ref, 'Close booking ' || coalesce(s.ref, '') || coalesce(' (' || nullif(trim(p_note), '') || ')', ''),
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending', jsonb_build_object('note', p_note));
  return 'requested';
end $function$;

-- 2. Reuse booking ------------------------------------------------------------------------------------------------------------
create or replace function public.reuse_booking(p_id uuid, p_new jsonb, p_reason text)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; blockers text[]; v_old jsonb; v_me text;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(s.tenant_id) then raise exception 'Reuse booking is only for RKS bookings.' using errcode = 'restrict_violation'; end if;
  if not public.acc_gate('rb.reuse.use', false) then raise exception 'You do not have access to reuse a booking. Ask an Admin to tick "Reuse booking" for you.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  blockers := public.booking_reuse_blockers(p_id);
  if coalesce(array_length(blockers, 1), 0) > 0 then raise exception 'This booking cannot be reused. %', array_to_string(blockers, ' ') using errcode = 'restrict_violation'; end if;
  p_new := coalesce(p_new, '{}'::jsonb) || jsonb_build_object('sales_owner_id', coalesce(nullif(p_new ->> 'sales_owner_id', ''), s.sales_owner_id::text, auth.uid()::text));
  select name into v_me from public.profiles where id = auth.uid();
  if public._admin_in(s.tenant_id) or public.is_rks_tenant(s.tenant_id) then  -- 1016: no reuse approval on RKS
    perform public._booking_reuse_apply(p_id, p_new, p_reason, v_me, now(), null, true);
    return 'applied';
  end if;
  v_old := jsonb_build_object('customer_name', s.customer_name, 'booking_type', s.booking_type, 'mode', s.mode, 'origin', s.origin, 'port_of_loading', s.port_of_loading, 'destination', s.destination,
                              'commodity', s.commodity, 'line_name', s.line_name, 'agent_name', s.agent_name, 'vessel_name', s.vessel_name, 'voyage_no', s.voyage_no);
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_reuse', p_id::text, s.ref, 'Reuse booking ' || s.ref || ': ' || trim(p_reason), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('old', v_old,
            'new', jsonb_build_object('customer_name', p_new ->> 'customer_name', 'booking_type', p_new ->> 'booking_type', 'mode', p_new ->> 'mode', 'origin', p_new ->> 'origin', 'port_of_loading', p_new ->> 'port_of_loading',
                                      'destination', p_new ->> 'destination', 'commodity', p_new ->> 'commodity', 'line_name', p_new ->> 'line_name', 'agent_name', p_new ->> 'agent_name', 'vessel_name', p_new ->> 'vessel_name', 'voyage_no', p_new ->> 'voyage_no'),
            'row', p_new, 'reason', trim(p_reason)));
  return 'requested';
end $function$;

-- 3. Change of a key booking field --------------------------------------------------------------------------------------------
create or replace function public.request_booking_change(p_id uuid, p_changes jsonb, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; k text; v_old jsonb := '{}'::jsonb; v_row jsonb; r public.ff_shipments%rowtype;
  allowed text[] := array['booking_type','incoterm','customer_name','booking_party_id','port_of_loading','port_of_loading_id','destination','destination_port_id','line_name','line_id'];
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any (allowed)) then raise exception '% cannot be changed this way.', k using errcode = 'restrict_violation'; end if;
  end loop;
  -- 0837: RKS staff with booking edit: applied directly, no approval
  if public.ff_rules_tenant(s.tenant_id) and public.acc_gate('rb.shipment.use', public.auth_role() = 'admin') then
    r := jsonb_populate_record(s, p_changes);
    update public.ff_shipments set booking_type = r.booking_type, incoterm = r.incoterm, customer_name = r.customer_name, booking_party_id = r.booking_party_id,
           port_of_loading = r.port_of_loading, port_of_loading_id = r.port_of_loading_id, destination = r.destination, destination_port_id = r.destination_port_id,
           line_name = r.line_name, line_id = r.line_id
     where id = p_id;
    return;
  end if;
  -- 1016: on RKS nothing goes to Approvals; without the Edit tick the change is refused
  if public.is_rks_tenant(s.tenant_id) then
    raise exception 'You do not have access to edit this booking. Ask an Admin to tick Edit on Bookings for you.' using errcode = 'insufficient_privilege';
  end if;
  v_row := to_jsonb(s);
  for k in select jsonb_object_keys(p_changes) loop v_old := v_old || jsonb_build_object(k, v_row -> k); end loop;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_change', p_id::text, s.ref, 'Change on ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending',
          jsonb_build_object('old', v_old, 'new', p_changes, 'reason', trim(p_reason)));
end $function$;

-- 4. Closed booking: read-only, except for an RKS Admin --------------------------------------------------------------------------
create or replace function public.guard_closed_booking()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_row jsonb; v_ff uuid; v_ff2 uuid; v_hit uuid;
begin
  if auth.uid() is null or coalesce(current_setting('app.booking_close', true), '') = '1' then return coalesce(new, old); end if;
  v_row := to_jsonb(coalesce(old, new));
  if tg_argv[0] = 'self' then v_ff := (v_row ->> 'id')::uuid;
  elsif tg_argv[0] = 'ff' then v_ff := nullif(v_row ->> 'ff_shipment_id', '')::uuid; if tg_op = 'UPDATE' then v_ff2 := nullif(to_jsonb(new) ->> 'ff_shipment_id', '')::uuid; end if;
  elsif tg_argv[0] = 'rate' then select l.ff_shipment_id into v_ff from public.ff_rate_lines l where l.id = nullif(v_row ->> 'rate_line_id', '')::uuid;
  elsif tg_argv[0] = 'invoice' then select i.ff_shipment_id into v_ff from public.invoices i where i.id = nullif(v_row ->> 'invoice_id', '')::uuid;
  end if;
  if v_ff is not null and public.ff_booking_locked(v_ff) then v_hit := v_ff;
  elsif v_ff2 is not null and v_ff2 is distinct from v_ff and public.ff_booking_locked(v_ff2) then v_hit := v_ff2;
  end if;
  if v_hit is not null then
    -- 1016: on RKS an Admin changes a closed booking directly; nobody else can
    if public.is_rks_tenant((select s.tenant_id from public.ff_shipments s where s.id = v_hit)) then
      if public.auth_role() = 'admin' then return coalesce(new, old); end if;
      raise exception 'This booking is closed. Only an Admin can change it.' using errcode = 'restrict_violation';
    end if;
    raise exception 'This booking is closed and read-only. Use "Request edit" to ask an Admin to open it.' using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end $function$;

-- 5. Open a closed booking for editing ----------------------------------------------------------------------------------------
create or replace function public.request_booking_reopen(p_ff uuid, p_reason text, p_hours integer)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; v_me text;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.ff_rules_tenant(s.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_booking_locked(p_ff) then raise exception 'This booking is not closed.' using errcode = 'restrict_violation'; end if;
  -- 1016: on RKS only an Admin opens a closed booking (and an Admin can also change it without opening it)
  if public.is_rks_tenant(s.tenant_id) and public.auth_role() <> 'admin' then
    raise exception 'This booking is closed. Only an Admin can change it.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_hours is not null and (p_hours < 1 or p_hours > 720) then raise exception 'Choose between 1 and 720 hours, or leave it empty for "until closed again".' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.auth_role() = 'admin' or (public.ff_rules_tenant(s.tenant_id) and public.acc_gate('rb.shipment.use', false)) then -- 0837
    perform set_config('app.booking_close', '1', true);
    update public.ff_shipments set reopen_until = case when p_hours is null then 'infinity'::timestamptz else now() + make_interval(hours => p_hours) end where id = p_ff;
    perform set_config('app.booking_close', '', true);
    perform public.audit_event('BOOKING_REOPENED', 'ff_shipments', p_ff, jsonb_build_object('by', v_me, 'reason', trim(p_reason), 'hours', p_hours));
    return 'reopened';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'booking_reopen' and entity_id = p_ff::text and status = 'Pending') then
    raise exception 'An edit request for this booking is already waiting for an Admin.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (s.tenant_id, 'booking_reopen', p_ff::text, s.ref,
          'Edit closed booking ' || coalesce(s.ref, '') || ' ' || case when p_hours is null then 'until closed again' else 'for ' || p_hours || ' h' end || ' (' || trim(p_reason) || ')',
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending', jsonb_build_object('reason', trim(p_reason), 'hours', p_hours));
  return 'requested';
end $function$;
