-- Undo 4040: the checks go, the seven functions are as before. No booking is changed; the reasons typed in bookings.edit_reason stay in the History of each booking. Put the website back first.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4040 and signature = '(done)') then raise exception '4040 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4040 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4040;
drop trigger if exists ac_guard_nv_booking_checks on public.bookings;
drop trigger if exists ac_guard_ff_booking_checks on public.ff_shipments;
drop function if exists public.guard_nv_booking_checks();
drop function if exists public.guard_ff_booking_checks();
drop function if exists public.booking_money_made(uuid, uuid);
drop function if exists public.nvocc_boxes_on(uuid);
alter table public.ff_edit_log drop constraint ff_edit_log_gate_check;
do $c$ begin
  alter table public.ff_edit_log add constraint ff_edit_log_gate_check check (gate = any (array['draft approved'::text, 'released'::text]));
exception when check_violation then -- reasons kept meanwhile stay; the old rule holds for new ones
  alter table public.ff_edit_log add constraint ff_edit_log_gate_check check (gate = any (array['draft approved'::text, 'released'::text])) not valid;
end $c$;
alter table public.bookings drop column if exists edit_reason;
notify pgrst, 'reload schema';
