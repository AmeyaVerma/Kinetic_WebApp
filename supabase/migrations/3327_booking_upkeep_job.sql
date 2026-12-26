-- 3327 (RKS audit F72, F157). The job behind 3322 and 3324: every 30 minutes the on-board step follows its date and finished RKS bookings close by themselves.
create or replace function public.rks_booking_upkeep() returns text language plpgsql security definer set search_path to 'public' as $$
declare a int; b int;
begin
  a := public.rks_auto_on_board();
  b := public.rks_auto_close();
  return format('on board %s, closed %s', a, b);
end $$;
revoke all on function public.rks_booking_upkeep() from public, anon, authenticated;
select cron.schedule('rks-booking-upkeep', '12,42 * * * *', 'select public.rks_booking_upkeep()');
