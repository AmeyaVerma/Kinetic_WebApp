-- Undo of 4054. No invoice or note is changed. An amount typed per container stays as the total it stood at.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4054) then raise exception '4054 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4054 and signature like 'public.%' loop execute r.body; end loop;
end $u$;
drop trigger zz_boxes_change_sell on public.booking_containers;
drop trigger zz_boxes_change_sell on public.bookings;
drop trigger ab_charge_per_box on public.booking_charges;
drop function public.tg_boxes_change_sell(), public.tg_charge_per_box(), public._nv_box_count(uuid);
alter table public.booking_charges drop column per_box;
drop function public._ff_close_unbilled(uuid), public._purchase_in(uuid, uuid), public._gst_ok(text, numeric, text, boolean), public.credit_note_state(uuid), public._credit_note_yes(uuid);
delete from public._functions_before where migration = 4054;
notify pgrst, 'reload schema';
