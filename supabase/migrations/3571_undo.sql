-- Undo 3571. The numbers typed by type stay in bookings.free_days and the standards stay in their table; nothing reads them once the bodies are back.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists zz_kl_free_days_follow on public.booking_containers;
drop trigger if exists zz_kl_free_days_follow on public.dnd_customer_overrides;
drop function if exists public._kl_boxes_due(uuid, integer);
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3571 loop execute r.body; end loop;
end $u$;
revoke all on function public._kl_boxes_due(uuid, integer) from public, anon, authenticated;
delete from public._functions_before where migration = 3571;
drop function if exists public.kl_free_days_follow(), public.kl_free_standard_save(text, text, text, integer, date), public.kl_free_standards(), public.kl_free_days_set(uuid, jsonb, integer, boolean), public.kl_free_days_for(text[], text, text, date, text), public.kl_free_days(uuid),
  public._kl_free_view(public.bookings), public._kl_export_clocks(uuid), public._kl_first_charge(date, integer, date[]), public._kl_free_from_cro(uuid, text, integer), public._kl_free_ok(uuid, uuid), public._kl_free_days(uuid, text, text), public._kl_free_build(public.bookings, jsonb), public._kl_free_groups(public.bookings),
  public._kl_free_lead(jsonb, text), public._kl_free_standard(uuid, text, text, text, date), public._kl_box_group(uuid, text), public._kl_group_label(text), public._kl_port_key(text);
