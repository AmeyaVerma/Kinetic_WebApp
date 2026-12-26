-- Undo 3685: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3685 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger if exists zz_tell_next_agent on public.kl_agent_collections;
drop trigger if exists zz_kl_tell_next on public.invoices; drop trigger if exists zz_kl_tell_next on public.invoice_receipts; drop trigger if exists zz_kl_tell_next on public.kl_agent_collections; drop trigger if exists zz_kl_tell_next on public.kl_do_checks;
drop trigger if exists zz_kl_tell_next on public.bls; drop trigger if exists zz_kl_tell_next on public.kl_bl_surrenders; drop trigger if exists zz_kl_tell_next on public.kl_delivery_orders; drop trigger if exists zz_kl_tell_next on public.release_overrides; drop trigger if exists zz_kl_tell_next on public.booking_milestones;
drop trigger if exists zz_kl_tell_next_ins on public.container_activity_marks; drop trigger if exists zz_kl_tell_next_upd on public.container_activity_marks; drop trigger if exists zz_kl_tell_next_ins on public.container_events;
drop function if exists public.tg_kl_tell_next(), public.tg_kl_tell_next_boxes(), public._kl_tell_next(uuid), public._kl_next_facts(uuid);
-- What was told stays noted in kl_told, so nothing rings twice if this is switched on again.
delete from public._functions_before where migration = 3685;
notify pgrst, 'reload schema';
