-- Undo 3714 (after undoing 3720): the first Kinetic customer portal's calls open again.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3714 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
revoke all on function public.kl_customer_my_bookings(), public.kl_customer_booking(uuid), public.kl_customer_invoices(uuid), public.kl_customer_box_clock(uuid) from public, anon;
grant execute on function public.kl_customer_my_bookings(), public.kl_customer_booking(uuid), public.kl_customer_invoices(uuid), public.kl_customer_box_clock(uuid) to authenticated, service_role;
drop function if exists public._release_blocked_full(uuid, uuid);
delete from public._functions_before where migration = 3714;
notify pgrst, 'reload schema';
