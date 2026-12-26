-- Undo 3600. The ports, charges and rates typed stay in their tables, which nobody can open without the functions; running 3600 again shows them as before.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
delete from public.access_grants where key = 'local_charges.page.view';
delete from public.role_grants where item_key = 'local_charges.page.view';
delete from public.user_changes where item_key = 'local_charges.page.view';
delete from public.access_items where key = 'local_charges.page.view';
delete from public.access_catalogue where key = 'local_charges.page.view';
drop function if exists public._lc_resolve(uuid, uuid, uuid, text, uuid, date), public._lc_item(uuid, uuid, text), public._lc_port_own(uuid, uuid, text), public._lc_port(uuid, text), public._lc_type(uuid, text), public._lc_key(text), public._lc_view(), public._lc_edit();
drop trigger if exists lc_rates_keep on public.lc_rates;
drop table if exists public.lc_editing; -- only a mark of a few minutes: who has a sheet open
drop function if exists public.tg_lc_rates_keep();
delete from public._functions_before where migration = 3600 and signature = '(done)';
