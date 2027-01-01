-- Undo 3928: every Admin of Fedrex sees profit and other billing again. The website before it goes first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3928 and signature = '(done)') then raise exception '3928 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3928 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop policy "cfs other billing profit read" on public.cfs_other_billing;
create policy "cfs other billing admin read" on public.cfs_other_billing for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_fedrex_tenant(public.auth_tenant_id()) and public.is_admin()));
drop function public.cfs_sees_profit(); drop table public.cfs_profit_viewers;
delete from public._functions_before where migration = 3928;
notify pgrst, 'reload schema';
