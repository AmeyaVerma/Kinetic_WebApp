-- 1340 undo: drops the two tick columns. Run 1341_undo.sql first if 1341 was applied.
-- The words in consignee / notify_party stay, so the bookings still read the same.
alter table public.bookings drop column if exists notify_same_as_consignee;
alter table public.bookings drop column if exists consignee_to_order;
