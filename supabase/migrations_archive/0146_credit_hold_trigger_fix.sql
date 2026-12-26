-- Fix to 0145: the credit-hold trigger functions are shared by bookings and ff_shipments, but a
-- plpgsql expression that mentions a column the other table lacks (credit_hold, ref, booking_ref)
-- fails at run time even when guarded by an AND/CASE. Branch with IF on the table name instead.

-- bookings.booking_party_id is text, ff_shipments.booking_party_id is uuid: read both safely.
create or replace function public.try_uuid(p text) returns uuid
language plpgsql immutable as $f$
begin
  return p::uuid;
exception when others then
  return null;
end $f$;

create or replace function public.auto_credit_hold_before() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare cp record;
begin
  if coalesce(new.is_test, false) then return new; end if;
  if tg_table_name = 'ff_shipments' then
    -- a shipment already held by the sell-limit rule keeps that hold and its own approval
    if coalesce(new.credit_hold, false) then return new; end if;
  end if;
  select * into cp from public.credit_position(public.try_uuid(new.booking_party_id::text), new.tenant_id);
  if not coalesce(cp.over_limit, false) then return new; end if;
  if tg_table_name = 'bookings' then
    new.workflow_status := 'Hold';
  else
    new.credit_hold := true;
    new.workflow_status := 'On Hold';
  end if;
  perform set_config('app.credit_hold_new', new.id::text, true);
  return new;
end $fn$;

create or replace function public.auto_credit_hold_after() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare cp record; v_me text; v_ref text; v_booking uuid;
begin
  if coalesce(current_setting('app.credit_hold_new', true), '') <> new.id::text then return new; end if;
  perform set_config('app.credit_hold_new', '', true);
  select * into cp from public.credit_position(public.try_uuid(new.booking_party_id::text), new.tenant_id);
  select name into v_me from public.profiles where id = auth.uid();
  if tg_table_name = 'bookings' then
    v_ref := new.booking_ref; v_booking := new.id;
  else
    v_ref := new.ref; v_booking := null;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (new.tenant_id, 'credit_hold', new.id::text, v_booking, v_ref,
          'Credit hold ' || v_ref || ': unpaid INR ' || round(coalesce(cp.used_inr, 0)) || case when cp.limit_inr is null then ' on a cash-in-advance account' else ' is over the limit of INR ' || round(cp.limit_inr) end,
          coalesce(v_me, 'System (credit gate)'), 'Pending',
          jsonb_build_object('creditHoldTable', tg_table_name, 'creditHoldId', new.id, 'unpaidInr', round(coalesce(cp.used_inr, 0)), 'limitInr', round(cp.limit_inr)));
  return new;
end $fn$;
