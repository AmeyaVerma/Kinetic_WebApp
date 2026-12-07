-- 0264: K6 gap. NOT APPLIED: waits for Ameya's own yes.
-- Applied (when approved) through execute_sql as one begin; ... commit; transaction.
-- A portal booking request could be approved with no customer, port of loading or port of discharge, giving a real booking that the K6 rules
-- (0259) would only stop later, when someone tries to confirm it. approve_booking_request now refuses up front, naming what is missing and
-- telling the Admin to reject it with a reason so the customer can send it again. Container type and quantity are NOT required here: a customer
-- may not know them, and the confirm rule (0259) still requires them before the booking leaves Booked.
-- Everything else in the function is exactly as it was (0092). The portal form already requires both ports, so a normal request is unaffected.
create or replace function public.approve_booking_request(
  p_request uuid,
  p_decided_by text
)
returns text
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_req   public.booking_requests%rowtype;
  v_ref   text;
  v_id    uuid;
  v_p     jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an Admin can approve a booking request.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_req from public.booking_requests where id = p_request for update;
  if not found then
    raise exception 'That booking request does not exist.' using errcode = 'no_data_found';
  end if;
  if v_req.status = 'Approved' then
    raise exception 'That request was already approved as %.',
      coalesce((select booking_ref from public.bookings where id = v_req.booking_id), 'a booking')
      using errcode = 'restrict_violation';
  end if;
  if v_req.status = 'Rejected' then
    raise exception 'That request was rejected and cannot be approved.'
      using errcode = 'restrict_violation';
  end if;

  v_p := coalesce(v_req.payload, '{}'::jsonb);
  if coalesce(trim(v_req.party_id::text), '') = '' or coalesce(trim(v_p->>'pol'), '') = '' or coalesce(trim(v_p->>'pod'), '') = '' then
    raise exception 'This request cannot be approved yet. Missing: %. Reject it with a reason so the customer can send it again.',
      array_to_string(array_remove(array[
        case when coalesce(trim(v_req.party_id::text), '') = '' then 'customer' end,
        case when coalesce(trim(v_p->>'pol'), '') = '' then 'port of loading' end,
        case when coalesce(trim(v_p->>'pod'), '') = '' then 'port of discharge' end], null), ', ')
      using errcode = 'restrict_violation';
  end if;
  v_ref := public.allocate_booking_ref();

  -- Only the fields a portal user can sensibly propose are taken from the
  -- payload. Anything operational -- depots, vessel, agents, costing -- is
  -- left for staff to set on the real booking, because a customer is not in a
  -- position to choose them and a half-filled booking is easier to finish
  -- than one filled with guesses.
  insert into public.bookings (
    booking_ref, module, direction, booking_party_id, booking_party_name,
    booking_date, shipper, consignee, notify_party,
    pol, pod, commodity, container_type, container_qty,
    packages, package_type, gross_weight_kg, customer_reference,
    cancelled, workflow_status
  ) values (
    v_ref, 'nvocc',
    coalesce(v_p->>'direction', 'Export'),
    v_req.party_id::text,
    coalesce(v_p->>'bookingPartyName', (select display_name from public.parties where id = v_req.party_id)),
    coalesce((v_p->>'bookingDate')::date, current_date),
    v_p->>'shipper', v_p->>'consignee',
    coalesce(v_p->>'notifyParty', 'Same as consignee'),
    v_p->>'pol', v_p->>'pod', v_p->>'commodity',
    v_p->>'containerType',
    nullif(v_p->>'containerQty', '')::int,
    nullif(v_p->>'packages', '')::int,
    v_p->>'packageType',
    nullif(v_p->>'grossWeightKg', '')::numeric,
    v_p->>'customerReference',
    false, 'Booked'
  )
  returning id into v_id;

  update public.booking_requests
     set status = 'Approved',
         booking_id = v_id,
         decided_by = p_decided_by,
         decided_at = now()
   where id = p_request;

  return v_ref;
end
$fn$;
