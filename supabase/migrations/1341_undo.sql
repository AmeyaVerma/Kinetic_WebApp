-- 1341 undo: turns off only the ticks 1341 turned on (ids in _fix_1341), then drops the record table.
update public.bookings b set consignee_to_order = false
  from public._fix_1341 f where f.booking_id = b.id and f.col = 'consignee_to_order';
update public.bookings b set notify_same_as_consignee = false
  from public._fix_1341 f where f.booking_id = b.id and f.col = 'notify_same_as_consignee';
drop table if exists public._fix_1341;
