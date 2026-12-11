-- T3 07 New booking (redesign). Not applied by T3: Ameya applies it.
-- Customer reference on RKS bookings (the customer's own PO or job number). Shown on the booking, not money.
-- Until it is applied, New booking puts the reference into the booking's first comment instead.
alter table public.ff_shipments add column if not exists customer_reference text;
