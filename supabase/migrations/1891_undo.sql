-- Undo 1891: the feed stops. What it saved stays on the page, with its "last synced" time.
update public.zoho_bank_feed_config set value = 'off' where key = 'enabled';
select cron.unschedule(jobid) from cron.job where jobname = 'zoho-bank-feed';
