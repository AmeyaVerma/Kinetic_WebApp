-- Undo 3661: the functions as they were. The column cost_type stays, unused, so nothing typed is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3661 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3661;
drop function if exists public.kl_booking_boxes(text);
alter table public.kl_port_invoices drop constraint if exists kl_port_invoices_cost_type_ok;
notify pgrst, 'reload schema';
