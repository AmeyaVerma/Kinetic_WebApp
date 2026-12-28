-- Undo 4015: one morning summary per company again, for the reader of rks_check_settings; the other people's summaries go. Put the website back first, so the triangle is there again.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4015 and signature = '(done)') then raise exception '4015 is not there. Nothing was changed.'; end if;
  delete from public.rks_check_rows w using public.rks_check_reports p, public.rks_check_settings s where p.id = w.report_id and p.kind = 'morning' and s.tenant_id = p.tenant_id and s.recipient <> p.for_user;
  delete from public.rks_check_reports p using public.rks_check_settings s where p.kind = 'morning' and s.tenant_id = p.tenant_id and s.recipient <> p.for_user;
  delete from public.rks_check_fine n using public.rks_check_settings s where s.tenant_id = n.tenant_id and s.recipient <> n.for_user;
  delete from public.rks_check_rows w using public.rks_check_rules q where q.code = w.rule and q.source::text in ('_rks_mng_gaps', '_kl_mng_gaps');
  for r in select body from public._functions_before where migration = 4015 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public.rks_check_rules where source::text in ('_rks_mng_gaps', '_kl_mng_gaps');
update public.rks_check_rules set who = 'Chitra' where dept = 'Sailing and arriving';
update public.rks_check_rules set dept = 'Accounts', who = 'Sudarshan', sort = 4070 where code = 'mk_soa';
alter table public.rks_check_reports drop constraint rks_check_reports_one_each, add constraint rks_check_reports_tenant_id_kind_for_day_key unique (tenant_id, kind, for_day);
drop function public._rks_mng_gaps(uuid, date), public._kl_mng_gaps(uuid, date), public._rks_morning_make_for(uuid, uuid, date, boolean), public.rks_morning_mine(), public._rks_morning_depts(uuid, uuid);
drop table public.rks_morning_readers;
delete from public._functions_before where migration = 4015;
notify pgrst, 'reload schema';
