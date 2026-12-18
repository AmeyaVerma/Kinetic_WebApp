-- 1340 (schema): two ticks on a booking for the NVOCC booking form (audit row 009, K-F13 parties).
--   consignee_to_order        the consignee is "To order" (the consignee text still says TO ORDER, as documents print it)
--   notify_same_as_consignee  the notify party is "Same as consignee" (the notify text still says Same as consignee)
-- Columns only, both default false, so RKS and Fedrex rows are not changed. The app works before this file is applied:
-- the form writes the words into consignee / notify_party as before and ignores a missing column.
-- Data for the rows already there is in 1341 (Kinetic only).
alter table public.bookings add column if not exists consignee_to_order boolean not null default false;
alter table public.bookings add column if not exists notify_same_as_consignee boolean not null default false;
comment on column public.bookings.consignee_to_order is 'NVOCC booking form tick: consignee is To order (text kept in consignee).';
comment on column public.bookings.notify_same_as_consignee is 'NVOCC booking form tick: notify party is Same as consignee (text kept in notify_party).';
