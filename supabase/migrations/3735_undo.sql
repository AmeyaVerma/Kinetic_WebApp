-- Undo 3735: the functions, rules and rights as they were. Run before the undo of 3733 and every older file.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3735 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop policy if exists "the full old copy is for Admins" on public.ff_reuse_history;
drop policy if exists rks_money_admin_only on public.quotes;
drop policy if exists rks_money_admin_only on public.quotations;
drop policy if exists "not for portal logins" on public.doc_system_checks;
drop policy if exists "not for portal logins" on public.bl_learned_blocked;
drop policy if exists "not for portal logins" on public.bl_layout_hints;
drop policy if exists "salaries are for Admins" on public.employee_pay;
drop policy if exists "salaries are for Admins" on public.payroll_runs;
drop function if exists public.rks_previous_uses(uuid), public._ff_discount_reference(uuid);
grant execute on function public.rks_close_blockers(uuid), public.kl_portal_box_summary(uuid) to authenticated;
delete from public._functions_before where migration = 3735;
notify pgrst, 'reload schema';
