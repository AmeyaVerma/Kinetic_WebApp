-- Undo 3626: only RKS has a weekly check again. Kinetic's reports already made stay in the tables; nobody can open them
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3626 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3626;
drop function if exists public.to_put_right(), public._kl_chk_bookings(uuid, date), public._kl_chk_boxes(uuid, date), public._kl_chk_money(uuid, date), public._kl_chk_customers(uuid, date), public._kl_chk_open(uuid, date), public._kl_agents_unsettled(uuid, uuid);
delete from public.rks_check_settings where tenant_id in (select id from public.tenants where company_kind = 'kinetic');
delete from public.rks_check_rules where companies = '{kinetic}' and code like 'kl\_%' and not 'morning' = any (reports);
alter table public.rks_check_rules drop column companies, drop column needs, drop column put_right;
notify pgrst, 'reload schema';
