-- Undo 3637: the six switches of Kinetic off, the waiting mail queued again
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3637 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3637;
update public.kl_settings s set value = 'false', updated_at = now() from public.tenants t where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key in ('salary', 'report_problem', 'mail_needs_sender', 'credit_limit_off', 'comment_tick', 'portal_money_roles');
do $k$ begin -- the table is there only if 3637 was run: it is one of the files held back to the end of the release
  if to_regclass('public._kept_3637') is not null then update public.notification_outbox o set status = 'Queued', last_error = k.was from public._kept_3637 k where o.id = k.id and o.status = 'Expired'; end if;
end $k$;
drop table if exists public._kept_3637;
notify pgrst, 'reload schema';
