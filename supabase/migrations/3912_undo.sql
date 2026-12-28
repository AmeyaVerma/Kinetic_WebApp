-- Undo 3912. The new charges stay in the charge master, switched off. Stops when rates by job type or weight are there: without those columns DRT's bills would be checked against the wrong rate.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3912 and signature = '(done)') then raise exception '3912 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.cfs_buy_rates where jo_type is not null or ton_from is not null or ton_to is not null) then raise exception 'There are purchase rates by job type or weight. Keep a copy, take them out, then run this again. Nothing was changed. (The website before 3912 works with them in place, but does not tell them apart.)'; end if;
  for r in select body from public._functions_before where migration = 3912 and signature <> '(done)' loop execute r.body; end loop;
  alter table public.cfs_buy_rates drop column jo_type, drop column ton_from, drop column ton_to;
  update public.cfs_charges set active = false where code in ('buy_port_tpt', 'buy_port_tpt_scan', 'buy_rail_in', 'buy_rail_out', 'buy_scan_rail_d1', 'buy_scan_rail_d2', 'buy_seal_cut', 'buy_rework_below50', 'buy_rework_above50');
end $u$;
delete from public._functions_before where migration = 3912;
notify pgrst, 'reload schema';
