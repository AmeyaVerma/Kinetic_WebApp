-- A second run stops here and changes nothing; 3681_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3681 and signature = '(done)') then raise exception '3681 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3681 DATA, Kinetic FREIGHT (C1): each lifecycle step gets its phase (1 to 8), so the ship and the counts stand on the same 8 phases as at RKS and the next step is taken by phase
-- (a booking that has arrived no longer asks for "Booking request received"). No Kinetic step had a phase before.
--   1. 114 of the 154 steps in use share their code with an RKS step: they take its phase, its place in the list and its name. Names that change: "Containers discharged at FPOD" becomes
--      "Containers discharged at POD"; "DO order raised on the line's portal" becomes "DO request raised" (sea FCL and LCL).
--   2. The other 40 (air, and the old lists without a mode) have no code. Their phase is given here by hand, for a look by a person. Name and place stay.
--      Phases of an import: 1 Booking, 2 Documents, 3 Sailing, 4 Arrival, 5 DO and CHA, 6 Containers out, 7 Billing, 8 Close. Of an export: 1 Booking, 2 Containers, 3 Documents,
--      4 Customs and gate-in, 5 Sailing, 6 BL release, 7 Billing, 8 Close.
-- No tick is touched. Every old value is kept in _kl_steps_before and comes back with the undo.
create table if not exists public._kl_steps_before (step_id uuid primary key, name text not null, seq integer not null, phase smallint, changed_at timestamptz not null default now());
alter table public._kl_steps_before enable row level security;
revoke all on public._kl_steps_before from public, anon, authenticated;
do $d$
declare v_rks uuid := (select id from public.tenants where company_kind = 'rks'); v_n int;
begin
  insert into public._kl_steps_before (step_id, name, seq, phase)
  select s.id, s.name, s.seq, s.phase from public.lifecycle_steps s join public.tenants t on t.id = s.tenant_id and t.company_kind = 'kinetic' where s.active and s.phase is null;

  update public.lifecycle_steps s set phase = r.phase, name = r.name, seq = r.seq
    from public._kl_steps_before b, public.lifecycle_steps r
   where s.id = b.step_id and s.code is not null and r.tenant_id = v_rks and r.code = s.code and r.direction = s.direction and r.mode is not distinct from s.mode and r.phase is not null;

  update public.lifecycle_steps s set phase = v.phase
    from public._kl_steps_before b, (values
      ('Export', 'Air', 'Cargo received and weighed', 2), ('Export', 'Air', 'House AWB prepared', 3), ('Export', 'Air', 'Customs clearance', 4), ('Export', 'Air', 'Master AWB handed to the airline', 4),
      ('Export', 'Air', 'Flight departed', 5), ('Export', 'Air', 'Pre-alert sent', 6), ('Export', 'Air', 'Flight arrived', 5), ('Export', 'Air', 'Costing reviewed and job closed', 8),
      ('Import', 'Air', 'Pre-alert and AWB checked', 2), ('Import', 'Air', 'Flight arrived', 4), ('Import', 'Air', 'Arrival notice sent', 4), ('Import', 'Air', 'Invoice paid', 7),
      ('Import', 'Air', 'DO released', 5), ('Import', 'Air', 'Customs clearance', 5), ('Import', 'Air', 'Delivered', 6), ('Import', 'Air', 'Costing reviewed and job closed', 8),
      ('Export', null, 'Booking confirmed', 1), ('Export', null, 'Empty container picked up', 2), ('Export', null, 'Stuffing done', 2), ('Export', null, 'Shipping bill filed', 4), ('Export', null, 'VGM submitted', 3),
      ('Export', null, 'SI submitted', 3), ('Export', null, 'Gate-in at port', 4), ('Export', null, 'BL draft approved', 3), ('Export', null, 'Sailed (on board)', 5), ('Export', null, 'BL released', 6),
      ('Export', null, 'Arrived at destination', 5), ('Export', null, 'Delivered', 5), ('Export', null, 'Closed', 8),
      ('Import', null, 'Pre-alert received', 2), ('Import', null, 'Vessel sailed from origin', 3), ('Import', null, 'IGM filed', 4), ('Import', null, 'Arrived at POD', 4), ('Import', null, 'CAN sent', 4),
      ('Import', null, 'DO issued', 5), ('Import', null, 'Bill of entry filed', 5), ('Import', null, 'Customs cleared', 5), ('Import', null, 'Delivered', 6), ('Import', null, 'Empty returned', 6), ('Import', null, 'Closed', 8)
    ) v(direction, mode, name, phase)
   where s.id = b.step_id and s.code is null and s.phase is null and s.direction = v.direction and s.mode is not distinct from v.mode and s.name = v.name;

  -- a step in use without a phase is counted nowhere on screen: say which, rather than hide it
  select count(*) into v_n from public.lifecycle_steps s join public._kl_steps_before b on b.step_id = s.id where s.phase is null;
  if v_n > 0 then raise exception '3681: % steps in use got no phase: %', v_n, (select string_agg(coalesce(s.mode, 'no mode') || ' ' || s.direction || ' "' || s.name || '"', ', ') from public.lifecycle_steps s join public._kl_steps_before b on b.step_id = s.id where s.phase is null); end if;
end $d$;

insert into public._functions_before (migration, signature, body) values (3681, '(done)', 'select 1');
notify pgrst, 'reload schema';
