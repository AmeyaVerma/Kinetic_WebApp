-- 1891 · Switch the Zoho bank feed on (19 Dec, Ameya: "every 1 minute or so"). Needs 1890 and the edge function zoho-bank-feed deployed
-- with verify_jwt off (it checks the key in zoho_bank_feed_config itself). The tick runs every minute; it calls Zoho only when a company
-- is due: every minute while an Admin has Finance > Bank open, every 10 minutes otherwise, never past 1000 Zoho calls a day.
-- Pace and cap are rows in zoho_bank_feed_config (busy_minutes, idle_minutes, daily_call_cap). Undo: 1891_undo.sql.
select cron.unschedule(jobid) from cron.job where jobname = 'zoho-bank-feed';
select cron.schedule('zoho-bank-feed', '* * * * *', 'select public.zoho_bank_feed_tick()');
update public.zoho_bank_feed_config set value = 'on' where key = 'enabled';
