-- Undo of 4076. Put the website back first. Which bookings had dates of their own stays readable in public._data_before_4076; those bookings keep the dates they show until their voyage next changes.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4076) then raise exception '4076 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4076 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
create table if not exists public._data_before_4076 (what text, id uuid, kept jsonb, kept_at timestamptz default now());
alter table public._data_before_4076 enable row level security;
revoke all on public._data_before_4076 from public, anon, authenticated;
insert into public._data_before_4076 (what, id, kept)
select 'freight', s.id, jsonb_build_object('ref', s.ref, 'voyage', s.voyage_id, 'pol_eta', s.pol_eta, 'pol_etd', s.pol_etd, 'pod_eta', s.pod_eta) from public.ff_shipments s where s.own_dates
union all select 'nvocc', b.id, b.vessel_legs from public.bookings b where b.vessel_legs @> '[{"ownDates": true}]';
drop function public.change_booking_dates(uuid, uuid, date, date, date, jsonb), public._own_dates_on(uuid, uuid), public._own_dates_end(uuid, uuid), public._own_date_keys();
alter table public.ff_shipments drop column own_dates;
delete from public._functions_before where migration = 4076;
notify pgrst, 'reload schema';
