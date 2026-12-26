-- Undo 3561. The columns and the Customs holds stay (nothing typed is lost); nothing reads them once the bodies are back.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3561 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3561;
drop trigger if exists zy_kl_free_days_stamp on public.bookings;
drop function if exists public.kl_free_days_stamp(), public.kl_check_free_days(uuid, integer, integer), public.kl_customs_hold_save(uuid, uuid, uuid, date, date, jsonb, text), public.kl_customs_hold_decide(uuid, boolean, text), public.kl_customs_hold_remove(uuid, text),
  public._kl_box_clock(uuid), public._kl_free_days_checked(uuid), public._kl_box_date(uuid, uuid, text, text), public._kl_count_days(date, date, date[]), public._kl_held_days(uuid, uuid);
