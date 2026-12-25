-- Undo of 2950: the exchange rate button's tick.
delete from public.access_grants where key = 'topbar.fx.view';
delete from public.access_items where key = 'topbar.fx.view';
delete from public.access_catalogue where key = 'topbar.fx.view';
