-- Proof for 1400 (run after applying, read only, signed in as a Kinetic login: from the SQL editor auth_tenant_id() is empty). Each closed Kinetic NVOCC booking should now read Closed (unless cancelled).
select b.booking_ref, public.kl_booking_status(b.id) as status
  from public.bookings b
  join public.booking_milestones m on m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null
 where b.module = 'nvocc'
 order by b.booking_ref;
