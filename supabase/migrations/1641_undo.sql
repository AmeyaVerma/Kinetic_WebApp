-- Undo 1641: the automatic run stops. Admins' browsers still read BLs when a booking is opened, as before.
update public.bl_auto_config set value = 'off' where key = 'enabled';
select cron.unschedule(jobid) from cron.job where jobname = 'bl-auto-check';
