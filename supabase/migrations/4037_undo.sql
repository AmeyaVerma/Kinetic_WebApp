-- Undo 4037: the functions as they were. Put the website back first. Steps that ticked themselves from ICD dates stay ticked (the dates are true) under their old name; notices marked read stay read.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4037 and signature = '(done)') then raise exception '4037 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4037 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger if exists zz_approval_notices_read on public.rks_invoice_approval_steps;
drop trigger if exists zz_approval_notices_read on public.rks_invoice_approvals;
drop trigger if exists zz_approval_notices_read on public.approvals;
drop function if exists public.tg_approval_notices_read();
drop function if exists public.unbilled_proformas();
drop function if exists public._proforma_parts(uuid);
do $s$ declare r record; begin -- the next step's name goes back to CFS in or CFS out
  for r in select s.id from public.ff_shipments s where s.booking_type = 'Import' and s.deleted_at is null and not coalesce(s.lc_closed, false) and s.closed_at is null and coalesce(s.workflow_status, '') <> 'Cancelled'
            and public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id) loop perform public.ff_recompute_lifecycle(r.id); end loop;
end $s$;
delete from public._functions_before where migration = 4037;
notify pgrst, 'reload schema';
