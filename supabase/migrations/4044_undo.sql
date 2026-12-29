-- Undo 4044: every proforma needs its three approvers again. Approvals already given stay.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4044 and signature = '(done)') then raise exception '4044 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4044 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public._rks_appr_all(uuid);
alter table public.rks_invoice_approval_rules drop column approves_all;
delete from public._functions_before where migration = 4044;
notify pgrst, 'reload schema';
