-- Undo 3640: the NVOCC profit functions go. Run it only after the undos of 3641 and later: they use them.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3640 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_booking_profit(uuid), public._kl_nv_profit(uuid, date, date), public._kl_nv_profit_all(uuid, uuid), public._kl_nv_money(uuid, uuid), public._kl_cost_part(text), public._kl_nv_day(public.bookings), public._kl_fx_near(uuid, text, date);
delete from public._functions_before where migration = 3640;
notify pgrst, 'reload schema';
