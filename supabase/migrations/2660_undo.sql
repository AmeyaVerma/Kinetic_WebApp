-- Undo 2660: invoices go back to being made final with Create Tax Invoice alone. The approval history is dropped with its tables.
drop trigger if exists zz_guard_rks_invoice_approval on public.invoices;
drop trigger if exists zz_rks_invoice_approval_changed on public.invoices;
drop function if exists public.rks_invoice_approval_states(uuid[]), public.rks_invoice_approval_count(), public.rks_invoice_approval_list(), public.rks_invoice_approval_setup(), public.rks_invoice_approval_take_back(uuid),
  public.rks_invoice_approval_decide(uuid, boolean, text, text), public.rks_invoice_approval_send(uuid, text, text), public._rks_appr_json(uuid), public._rks_appr_tell_next(uuid), public._rks_appr_clear(uuid),
  public.guard_rks_invoice_approval(), public.tg_rks_invoice_approval_changed(), public._rks_appr_may_see(uuid), public._rks_appr_name(uuid), public._rks_appr_user(uuid, int),
  public._rks_appr_ok(uuid, text), public._rks_appr_fingerprint(uuid), public._rks_appr_on(uuid, text), public._rks_appr_rules(uuid);
drop table if exists public.rks_invoice_approval_steps, public.rks_invoice_approvals, public.rks_invoice_approval_rules;
do $$ declare v text; begin
  select pg_get_functiondef('public._push_collect(uuid,uuid,text)'::regprocedure) into v;
  if v like '%''invoice_approval''%' then execute replace(v, '''invoice_approval'', ', ''); end if;
end $$;
delete from public.notifications where type = 'invoice_approval';
notify pgrst, 'reload schema';
