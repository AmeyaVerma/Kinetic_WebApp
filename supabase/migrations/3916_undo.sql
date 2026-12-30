-- Undo 3916: anyone with the approvals tick decides again, as before. What was approved or rejected stays on the proformas and in the history of the job orders; the list of requests (who sent it, the notes) goes.
-- Put the website before it back first: the new Invoice approvals page needs these functions.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3916 and signature = '(done)') then raise exception '3916 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3916 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger cfs_proforma_changed on public.cfs_invoices;
drop function public.cfs_proforma_changed();
drop function public.cfs_proforma_send(uuid, text); drop function public.cfs_proforma_decide(uuid, boolean, text, text); drop function public.cfs_proforma_take_back(uuid);
drop function public.cfs_proforma_approvals(uuid); drop function public.cfs_proforma_states(); drop function public.cfs_approvers_info(); drop function public.cfs_approvers_set(uuid[]);
drop function public._cfs_is_approver(); drop function public._cfs_approvers_words(uuid); drop function public._cfs_approvers(uuid); drop function public._cfs_approval_on(uuid);
drop function public._cfs_proforma_event(uuid, text, text); drop function public._cfs_proforma_says(uuid);
drop table public.cfs_invoice_approvals; drop table public.cfs_approvers;
delete from public._functions_before where migration = 3916;
notify pgrst, 'reload schema';
