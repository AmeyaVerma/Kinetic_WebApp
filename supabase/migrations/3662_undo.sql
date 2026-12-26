-- Undo 3662 (after 3663): the functions as they were. The column nv_booking_id stays with what is in it. A match on an NVOCC booking alone keeps its row, so the old check is put back only for new rows.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3662 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3662;
drop trigger if exists bank_txn_links_nv on public.bank_txn_links;
drop function if exists public._bank_link_nv();
alter table public.bank_txn_links drop constraint bank_txn_links_check2;
do $u$ begin
  alter table public.bank_txn_links add constraint bank_txn_links_check2 check (kind <> 'booking' or booking_id is not null);
exception when check_violation then
  alter table public.bank_txn_links add constraint bank_txn_links_check2 check (kind <> 'booking' or booking_id is not null) not valid;
end $u$;
notify pgrst, 'reload schema';
