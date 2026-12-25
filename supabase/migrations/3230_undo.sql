-- Undo 3230: the hourly copy stops. The links and items it made stay; _zoho_item_by_name also reading the Zoho name is harmless without it.
select cron.unschedule('zoho-items');
drop function if exists public.zoho_items_tick();
