-- Undo 3399
select set_config('app.container_totals', '1', true); -- the old figure was below the net weight
update public.ff_shipments set gross_weight_kg = '97240' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and ref = 'RKSF2627000025' and gross_weight_kg = '119600';
select set_config('app.container_totals', '', true);
alter table public.ff_shipments disable trigger portal_ff_events;
update public.ff_shipments set eta = '2027-01-20T00:00:00Z' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and ref = 'RKSF2627000033' and eta::date = '2027-01-08';
alter table public.ff_shipments enable trigger portal_ff_events;
update public.notifications set read_at = null, title = substr(title, 11) where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and title = 'Returned: 1 container past the last day: RKSF2627000008';
