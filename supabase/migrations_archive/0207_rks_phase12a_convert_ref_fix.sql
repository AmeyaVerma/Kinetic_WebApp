-- Fix for 0204 (TEST S2): Create booking from quote returned a guessed booking number, because the server assigns the real number on insert
-- (trigger assign_ff_ref) and the function had also used up a number of its own. Now the insert takes the server's number and returns THAT ref.
-- NOT applied until Ameya says yes in the DEV chat.
create or replace function public.convert_quotation(p_id uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare q public.quotations%rowtype; v_ref text; v_ff uuid; v_sell numeric;
begin
  if not public.can_write_ff() then raise exception 'You cannot convert a quotation.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Accepted' then raise exception 'Only an accepted quotation can be made into a booking.' using errcode = 'restrict_violation'; end if;
  if q.mode not in ('Sea FCL', 'Sea LCL', 'Air') then raise exception 'A % quotation cannot become a booking yet: bookings are Sea FCL, Sea LCL or Air.', q.mode using errcode = 'restrict_violation'; end if;
  select coalesce(sum(amount) filter (where kind = 'sell'), 0) into v_sell from public.quotation_lines where quotation_id = q.id;
  perform set_config('app.allow_incomplete_booking', '1', true);
  insert into public.ff_shipments (tenant_id, ref, mode, customer_id, customer_name, booking_party_id, origin, destination, incoterm, commodity, stage, sell_amount, free_days, payment_terms, detention_terms, quotation_id, quote_no)
  values (q.tenant_id, 'PENDING', q.mode, q.customer_id::text, q.customer_name, q.customer_id, coalesce(q.origin, ''), coalesce(q.destination, ''), coalesce(q.incoterm, 'FOB'), q.commodity, 'Booking', v_sell, q.free_days, q.payment_terms, q.detention_terms, q.id, q.quote_no)
  returning id, ref into v_ff, v_ref;
  perform set_config('app.allow_incomplete_booking', '', true);
  insert into public.ff_vendor_lines (tenant_id, ff_shipment_id, role, vendor_name, buy_amount)
  select q.tenant_id, v_ff, l.vendor_role, l.vendor_name, l.amount from public.quotation_lines l where l.quotation_id = q.id and l.kind = 'cost';
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = 'Converted', converted_ff = v_ff where id = q.id;
  perform set_config('app.quotation_apply', '', true);
  return v_ref;
end $$;
