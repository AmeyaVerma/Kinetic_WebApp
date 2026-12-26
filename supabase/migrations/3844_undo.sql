-- Undo 3844 (after undoing 3850): no booking list with Hold or Release, no "Collected" and no request list for agents. What agents marked as collected stays and still counts; its amount and currency are lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists ab_kl_agent_booking_request on public.booking_requests;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3844 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_agent_bookings(), public.kl_agent_booking(text), public._kl_agent_doc_file(uuid), public.kl_agent_collect(text, numeric, text, date, text), public.kl_agent_request_set_party(uuid, uuid), public.kl_agent_requests(),
  public._kl_agent_booking_rows(text), public._kl_collect_end(uuid), public._kl_agent_release(uuid), public.tg_kl_agent_booking_request(), public._kl_agent_told(uuid, uuid, text, date);
alter table public.kl_agent_collections drop column if exists amount, drop column if exists currency, drop column if exists by_agent;
delete from public._functions_before where migration = 3844;
notify pgrst, 'reload schema';
