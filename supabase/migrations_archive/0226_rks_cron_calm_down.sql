-- 0226: calm the pg_cron jobs on Mumbai. NOT APPLIED: waits for Ameya's yes.
-- Over 3 hours: rks-work-tick (every minute) 180 runs, avg 11 s, max 451 s, 65 failed; push-run (every 2 min) 90 runs, 35 failed; zoho-status 2 failed;
-- every failure reads "job startup timeout" (the database could not even start the job). Each overdue run piles on top of the next one, so the load feeds itself.
--  * rks-work-tick: every 15 minutes (work is "due in 2 hours" / "overdue", so a quarter of an hour is fine).
--  * push-run: every 5 minutes (it already returns at once when phone notifications are off or nothing is queued).
--  * zoho-status: paused until Zoho is linked (K16: after go-live). Re-enable with: select cron.alter_job((select jobid from cron.job where jobname='zoho-status'), active := true);
--  * expire-quotations: paused, Quotations are removed in RKS.
--  * cutoff-reminders and ops-alerts stay hourly; their failures were the same startup timeout.
-- Nothing is deleted. Only the schedule or the active flag of these jobs changes.
do $do$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'rks-work-tick'), schedule := '*/15 * * * *');
    perform cron.alter_job((select jobid from cron.job where jobname = 'push-run'), schedule := '*/5 * * * *');
    perform cron.alter_job((select jobid from cron.job where jobname = 'zoho-status'), active := false);
    perform cron.alter_job((select jobid from cron.job where jobname = 'expire-quotations'), active := false);
  end if;
end $do$;
