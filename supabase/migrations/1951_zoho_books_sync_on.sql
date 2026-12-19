-- 1951 · Switch on the Zoho sales and purchases sync (19 Dec, Ameya: "match to bookings but only for admin and sudarshan sir").
-- Needs 1950 and the edge function zoho-books-sync deployed with verify_jwt off (it checks the key in zoho_books_config itself).
-- The tick runs every 10 minutes; it calls Zoho only when RKS is due: the newest page of invoices and of bills every hour, every page
-- since 1 Apr 2026 every 6 hours, and detail reads (one call per document, 50 a run) every 10 minutes only while some still wait.
-- Never past 400 Zoho calls a day for this sync, and never once it and the bank feed together reach 1600. Undo: 1951_undo.sql.
select cron.unschedule(jobid) from cron.job where jobname = 'zoho-books-sync';
select cron.schedule('zoho-books-sync', '*/10 * * * *', 'select public.zoho_books_tick()');
update public.zoho_books_config set value = 'on' where key = 'enabled';
