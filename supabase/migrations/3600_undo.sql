-- Undo 3600. The rates typed are lost with the tables: take a copy first.
delete from public.access_grants where key = 'local_charges.page.view';
delete from public.role_grants where item_key = 'local_charges.page.view';
delete from public.user_changes where item_key = 'local_charges.page.view';
delete from public.access_items where key = 'local_charges.page.view';
delete from public.access_catalogue where key = 'local_charges.page.view';
drop function if exists public._lc_resolve(uuid, uuid, uuid, text, uuid, date), public._lc_item(uuid, uuid, text), public._lc_port_own(uuid, uuid, text), public._lc_port(uuid, text), public._lc_type(uuid, text), public._lc_key(text), public._lc_view(), public._lc_edit();
drop table if exists public.lc_editing, public.lc_rates, public.lc_charges, public.lc_ports;
drop function if exists public.tg_lc_rates_keep();
delete from public._functions_before where migration = 3600 and signature = '(done)';
