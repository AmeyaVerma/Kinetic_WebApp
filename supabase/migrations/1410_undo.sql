-- Undo 1410. Puts every Kinetic box's state, place, booking link, report location and build year back from
-- public._fleet_1400_backup, removes the two boxes 1410 added (only if nothing else points at them yet) and the three depots
-- it added (only if no box sits there), then drops the grade, build month and condition note columns.
begin;
do $$
begin
  if to_regclass('public._fleet_1400_backup') is null then raise notice '1410 backup not found; nothing to put back'; return; end if;
  update public.containers c set status = b.status, fleet_status = b.fleet_status, current_port = b.current_port,
         current_depot_id = b.current_depot_id, current_booking_id = b.current_booking_id, last_event_at = b.last_event_at,
         report_location = b.report_location, manufacture_year = b.manufacture_year
    from public._fleet_1400_backup b where b.id = c.id;
  delete from public.containers c where c.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and c.container_no in ('FCIU2306920', 'DFSU1100590')
     and not exists (select 1 from public._fleet_1400_backup b where b.id = c.id)
     and not exists (select 1 from public.container_events e where e.container_id = c.id);
  delete from public.empty_depots e where e.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and e.source_ref = 'Fleet sheet 18 Dec 2026'
     and e.name in ('STAR MARINE - BND', 'LOTUS - SOHAR', 'AL MARSA - SOHAR')
     and not exists (select 1 from public.containers c where c.current_depot_id = e.id);
  drop table public._fleet_1400_backup;
end $$;
alter table public.containers drop constraint if exists containers_grade_check;
alter table public.containers drop constraint if exists containers_manufacture_month_check;
alter table public.containers drop column if exists grade;
alter table public.containers drop column if exists manufacture_month;
alter table public.containers drop column if exists condition_note;
commit;
