-- Undo 3629: only RKS has a morning summary again
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3629 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3629;
drop function if exists public._kl_mng_boxes(uuid, date), public._kl_mng_docs(uuid, date), public._kl_mng_voyages(uuid, date), public._kl_mng_accounts(uuid, date), public._kl_mng_admin(uuid, date);
delete from public.rks_check_rules where code like 'mk\_%';
update public.rks_check_rules set companies = '{rks}', needs = null where 'morning' = any (reports);
update public.rks_check_settings set morning_on = false where tenant_id in (select id from public.tenants where company_kind = 'kinetic');
notify pgrst, 'reload schema';
