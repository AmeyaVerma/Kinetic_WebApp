-- Undo 1951: the sync stops (the saved documents stay; 1950_undo.sql removes them).
update public.zoho_books_config set value = 'off' where key = 'enabled';
select cron.unschedule(jobid) from cron.job where jobname = 'zoho-books-sync';
