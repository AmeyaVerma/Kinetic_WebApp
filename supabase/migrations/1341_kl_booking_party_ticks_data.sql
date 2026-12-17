-- 1341 (data, Kinetic only): set the 1340 ticks on Kinetic bookings that already say "To order" / "Same as consignee".
-- Needs 1340. Touches only rows of the Kinetic tenant (346b813c-572d-487a-ba55-e800f04753fd); the text columns are not changed.
-- The ids changed are kept in _fix_1341 for 1341_undo.sql.
create table if not exists public._fix_1341 (booking_id uuid not null, col text not null, primary key (booking_id, col));
alter table public._fix_1341 enable row level security;

with changed as (
  update public.bookings b set consignee_to_order = true
   where b.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
     and b.consignee ~* '^\s*to\s+order\s*$' and not b.consignee_to_order
  returning b.id
)
insert into public._fix_1341 (booking_id, col) select id, 'consignee_to_order' from changed on conflict do nothing;

with changed as (
  update public.bookings b set notify_same_as_consignee = true
   where b.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
     and b.notify_party ~* '^\s*same\s+as\s+consignee\s*$' and not b.notify_same_as_consignee
  returning b.id
)
insert into public._fix_1341 (booking_id, col) select id, 'notify_same_as_consignee' from changed on conflict do nothing;
