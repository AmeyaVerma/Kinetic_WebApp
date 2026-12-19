-- 1621 proof. 1: the schedule. 2: the last runs (each should finish within a minute). 3: what each booking's last server check found.
select jobname, schedule, active, command from cron.job where jobname = 'bl-auto-check';
select (select value from public.bl_auto_config where key = 'enabled') enabled;
select started_at, finished_at, reader_version, files_read, bookings_checked, bookings_filled, error from public.bl_auto_runs order by started_at desc limit 10;
select s.ref, st.second_slot, st.status, st.detail, st.checked_at from public.bl_auto_state st join public.ff_shipments s on s.id = st.ff_shipment_id order by st.checked_at desc;
