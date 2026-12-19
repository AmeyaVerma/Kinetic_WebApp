-- 1641 · Switch the RKS BL checker's automatic run on: every 20 seconds (19 Dec, Ameya: "run automatically every 20 seconds").
-- Needs 1640, and the edge function bl-auto-check deployed (verify_jwt off: it checks the key in bl_auto_config itself).
-- Each tick is one cheap query (bl_auto_pending); the edge function is called only when a file or booking is waiting, or every 10 minutes.
-- Undo: 1641_undo.sql (stops the schedule; 1640's tables stay).
select cron.unschedule(jobid) from cron.job where jobname = 'bl-auto-check';
select cron.schedule('bl-auto-check', '20 seconds', 'select public.bl_auto_tick()');
update public.bl_auto_config set value = 'on' where key = 'enabled';
