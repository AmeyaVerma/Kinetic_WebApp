-- Undo of 4049: a debit note to an agent made in Invoicing is made and read again by whoever may read invoices.
set local lock_timeout = '5s';
do $u$ begin if not exists (select 1 from public._functions_before where migration = 4049) then raise exception '4049 has not been run. Nothing was changed.'; end if; end $u$;
drop policy "agent debit notes admin only" on public.invoices;
drop policy "soa agent extras own company" on public.soa_agent_extras;
drop trigger a_agent_debit_note on public.invoices;
drop function public.guard_agent_debit_note();
drop function public._is_agent_party(uuid, uuid);
delete from public._functions_before where migration = 4049;
notify pgrst, 'reload schema';
