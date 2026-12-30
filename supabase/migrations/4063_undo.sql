-- Undo of 4063: the old name back, only where 4063 changed it and nobody has changed the port since.
set local lock_timeout = '5s';
do $u$ begin if not exists (select 1 from public._functions_before where migration = 4063) then raise exception '4063 has not been run. Nothing was changed.'; end if; end $u$;
select set_config('app.key_change', '1', true), set_config('app.lifecycle_apply', '1', true);
update public.sea_ports p set name = b.was ->> 'name' from public._data_before_4063 b where b.tbl = 'sea_ports' and b.id = p.id and p.name = 'Hazira';
update public.vessel_voyages v set pod = b.was ->> 'pod' from public._data_before_4063 b where b.tbl = 'vessel_voyages' and b.id = v.id and v.pod = 'Hazira';
update public.ff_shipments s set destination = case when s.destination = 'Hazira' then b.was ->> 'destination' else s.destination end, fpod = case when s.fpod = 'Hazira' then b.was ->> 'fpod' else s.fpod end,
       edit_reason = 'Port name put back: Hazira Port/Surat'
  from public._data_before_4063 b where b.tbl = 'ff_shipments' and b.id = s.id and 'Hazira' in (s.destination, s.fpod);
update public.rks_booking_drafts d set title = replace(d.title, 'Hazira', 'Hazira Port/Surat'), payload = replace(d.payload::text, '"Hazira"', '"Hazira Port/Surat"')::jsonb
  from public._data_before_4063 b where b.tbl = 'rks_booking_drafts' and b.id = d.id and d.payload::text not like '%"Hazira Port/Surat"%';
select set_config('app.key_change', '', true), set_config('app.lifecycle_apply', '', true);
drop table public._data_before_4063;
delete from public._functions_before where migration = 4063;
notify pgrst, 'reload schema';
