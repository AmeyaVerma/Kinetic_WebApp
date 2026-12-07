-- 0263: K6 gap. NOT APPLIED: waits for Ameya's own yes.
-- Applied (when approved) through execute_sql as one begin; ... commit; transaction.
-- A Freight FWD booking on hold already refuses a new invoice (0217). An NVOCC booking on hold (0259) did not: its invoices hang on invoices.booking_id.
-- The same guard now also refuses a new invoice on an NVOCC booking whose workflow_status is 'Hold'. The Freight FWD / RKS lines of the function are unchanged;
-- RKS invoices have no booking_id, so nothing changes for RKS.
create or replace function public.guard_held_invoice() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.ff_shipment_id is not null and exists (select 1 from public.ff_shipments f where f.id = new.ff_shipment_id and f.on_hold) then
    raise exception 'This booking is on hold. Resume it before raising an invoice.' using errcode = 'restrict_violation';
  end if;
  if new.booking_id is not null and exists (select 1 from public.bookings b where b.id = new.booking_id and b.workflow_status = 'Hold') then
    raise exception 'This booking is on hold. Resume it before raising an invoice.' using errcode = 'restrict_violation';
  end if;
  if new.ff_shipment_id is not null and exists (select 1 from public.ff_shipments f where f.id = new.ff_shipment_id and f.is_test) then new.is_test := true; end if;
  return new;
end $$;
