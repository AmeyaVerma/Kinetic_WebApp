-- Undo 3822 (after undoing 3830, 3824 and 3823). Papers already accepted stay on the bookings, named "Internal: ..." so that no agent sees them; a typed SI keeps its row, but only 3810 undone removes the text.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- without the mark an agent would see the customer's papers: the old filter leaves out every name with "internal" in it
update public.booking_documents set doc_type = 'Internal: ' || doc_type where from_customer and not public._portal_doc_hidden(doc_type);
drop function if exists public.staff_doc_asks(), public.portal_my_doc_asks();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3822 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
revoke all on function public.staff_doc_asks(), public.portal_my_doc_asks() from public, anon;
grant execute on function public.staff_doc_asks(), public.portal_my_doc_asks() to authenticated, service_role;
drop function if exists public.kl_portal_send_si(text, jsonb, uuid), public.kl_paper_accept(uuid, text[], jsonb), public._kl_si_now(uuid, uuid), public._kl_is_si(text);
alter table public.booking_documents drop column if exists from_customer;
delete from public._functions_before where migration = 3822;
notify pgrst, 'reload schema';
