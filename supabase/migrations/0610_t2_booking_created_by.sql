-- T2 (Operations lists): who made each booking, for the "Mine" view on Bookings and Home.
-- ff_shipments has no created_by today. New rows get the signed-in user; old rows stay empty
-- (the screens then fall back to "last step ticked by me"). Safe to run twice.
alter table public.ff_shipments add column if not exists created_by uuid default auth.uid() references auth.users(id) on delete set null;
create index if not exists ff_shipments_created_by_idx on public.ff_shipments (created_by) where created_by is not null;
