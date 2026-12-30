-- 4063 · The port "Hazira Port/Surat" is called "Hazira" (Siddharth, 30 Dec: "Change hazira/surat port name to just Hazira"). RKS and Kinetic.
-- The Port master, the voyages, every freight booking (POD and FPOD, also closed ones) and the bookings still in draft. The port's code INHZA stays, so
-- nothing that goes by the code changes. NVOCC bookings follow the master by themselves (sync_port_rename).
-- NOT changed: the history, and papers already issued (they keep what was printed).
-- What was changed is kept in _data_before_4063. Undo: 4063_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4063 and signature = '(done)') then raise exception '4063 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
create table public._data_before_4063 (tbl text not null, id uuid not null, was jsonb not null, primary key (tbl, id));
alter table public._data_before_4063 enable row level security;
revoke all on public._data_before_4063 from public, anon, authenticated;
insert into public._data_before_4063
  select 'sea_ports', id, jsonb_build_object('name', name) from public.sea_ports where name = 'Hazira Port/Surat'
  union all select 'vessel_voyages', id, jsonb_build_object('pod', pod) from public.vessel_voyages where pod = 'Hazira Port/Surat'
  union all select 'ff_shipments', id, jsonb_build_object('destination', destination, 'fpod', fpod) from public.ff_shipments where 'Hazira Port/Surat' in (destination, fpod)
  union all select 'rks_booking_drafts', id, jsonb_build_object('title', title, 'payload', payload) from public.rks_booking_drafts
    where title like '%Hazira Port/Surat%' or payload::text like '%"Hazira Port/Surat"%';
select set_config('app.key_change', '1', true), set_config('app.lifecycle_apply', '1', true);
update public.sea_ports set name = 'Hazira' where name = 'Hazira Port/Surat';
update public.vessel_voyages set pod = 'Hazira' where pod = 'Hazira Port/Surat';
update public.ff_shipments set destination = case when destination = 'Hazira Port/Surat' then 'Hazira' else destination end, fpod = case when fpod = 'Hazira Port/Surat' then 'Hazira' else fpod end,
       edit_reason = 'Port renamed: Hazira Port/Surat to Hazira'
 where 'Hazira Port/Surat' in (destination, fpod);
update public.rks_booking_drafts set title = replace(title, 'Hazira Port/Surat', 'Hazira'), payload = replace(payload::text, '"Hazira Port/Surat"', '"Hazira"')::jsonb
 where id in (select id from public._data_before_4063 where tbl = 'rks_booking_drafts');
select set_config('app.key_change', '', true), set_config('app.lifecycle_apply', '', true);
do $c$ begin
  if exists (select 1 from public.sea_ports where name = 'Hazira Port/Surat') or exists (select 1 from public.vessel_voyages where pod = 'Hazira Port/Surat')
     or exists (select 1 from public.ff_shipments where 'Hazira Port/Surat' in (destination, fpod)) then raise exception '4063: the old name is still there. Nothing was changed.'; end if;
end $c$;
insert into public._functions_before (migration, signature, body) values (4063, '(done)', 'select 1');
notify pgrst, 'reload schema';
