-- Undo 3900: gate-out as it was. The new columns stay when something was written in them (depots, cancelled NOCs), else they go.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists cfs_box_guard on public.cfs_containers;
drop trigger if exists cfs_noc_guard on public.cfs_noc;
drop trigger if exists cfs_out_guard on public.cfs_containers;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3900 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
create trigger cfs_out_guard before update of cfs_out_date on public.cfs_containers for each row execute function public.cfs_out_guard();
drop function if exists public.cfs_box_guard();
drop function if exists public.cfs_noc_guard();
drop function if exists public.cfs_out_check(uuid, date);
drop function if exists public._cfs_out_missing(public.cfs_containers, date);
delete from public.cfs_config where key in ('out_payment_check', 'out_credit_customers', 'out_backdate_days');
do $c$ begin
  if not exists (select 1 from public.cfs_containers where empty_depot is not null or empty_ref is not null) then alter table public.cfs_containers drop column if exists empty_depot, drop column if exists empty_ref; end if;
  -- without 3900 a cancelled NOC would count again: the columns stay as a mark then
  if not exists (select 1 from public.cfs_noc where cancelled_at is not null) then alter table public.cfs_noc drop column if exists cancelled_at, drop column if exists cancelled_by_name, drop column if exists cancel_reason; end if;
end $c$;
delete from public._functions_before where migration = 3900;
notify pgrst, 'reload schema';
