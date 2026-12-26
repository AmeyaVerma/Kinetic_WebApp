-- Undo 3824 (after undoing 3830): the first Kinetic customer portal's calls open again.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3824 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
revoke all on function public.kl_customer_my_bookings(), public.kl_customer_booking(uuid), public.kl_customer_invoices(uuid), public.kl_customer_box_clock(uuid) from public, anon;
grant execute on function public.kl_customer_my_bookings(), public.kl_customer_booking(uuid), public.kl_customer_invoices(uuid), public.kl_customer_box_clock(uuid) to authenticated, service_role;
delete from public._functions_before where migration = 3824;
notify pgrst, 'reload schema';
