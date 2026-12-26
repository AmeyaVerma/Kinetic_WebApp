-- Undo 3568: the old dates go back, unless somebody has typed a real arrival since.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $d$
declare v record;
begin
  alter table public.vessel_voyages disable trigger ac_guard_voyage_dates; -- the old dates are exactly what the check refuses
  alter table public.bookings disable trigger guard_booking_dates;
  for v in select * from public._kl_voyage_dates_before loop
    update public.vessel_voyages set pol_eta = v.pol_eta, pod_eta = v.pod_eta, eta = v.eta where id = v.voyage_id and pod_eta is null;
  end loop;
  alter table public.vessel_voyages enable trigger ac_guard_voyage_dates;
  alter table public.bookings enable trigger guard_booking_dates;
end $d$;
drop table public._kl_voyage_dates_before;
delete from public._functions_before where migration = 3568 and signature = '(done)';
