-- 3572 DATA, Kinetic NVOCC: the booking counter stood at 63 on the copy of 25 Dec while KLNVO2627000064 exists already, so the next New booking would be given 64 and be refused.
-- The counter moves up to the highest number in use for its year. It never moves down, and no booking changes. Old value on the copy: nvocc_booking 2627 = 63 (becomes 64).
update public.document_sequences s set last_value = u.n
  from (select b.tenant_id, substr(b.booking_ref, 6, 4) fy, max(substr(b.booking_ref, 10)::int) n from public.bookings b where public.kl_tenant(b.tenant_id) and b.booking_ref ~ '^KLNVO\d{4}\d{6}$' group by 1, 2) u
 where s.tenant_id = u.tenant_id and s.series = 'nvocc_booking' and s.fy_code = u.fy and s.last_value < u.n;
