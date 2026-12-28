-- Undo 4012: no seals per depot; CROs are issued as before. Stops when seals were typed, so that no count is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4012 and signature = '(done)') then raise exception '4012 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.kl_seal_entries) then raise exception 'Seals were typed for depots. Nothing was changed.'; end if;
  if to_regprocedure('cron.unschedule(text)') is not null and exists (select 1 from cron.job where jobname = 'kl-seal-low') then perform cron.unschedule('kl-seal-low'); end if;
  for r in select body from public._functions_before where migration = 4012 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger kl_seal_gate_cro on public.cro_documents; drop trigger kl_seal_gate_cro on public.container_activity_marks; drop trigger kl_seal_told on public.container_events; drop trigger kl_seal_told on public.container_activity_marks;
drop table public.kl_seal_entries, public.kl_seal_told;
drop function public.kl_seals(), public.kl_seal_save(uuid, text, int, date, text), public.kl_seal_history(uuid), public.kl_seal_remind(), public._kl_seal_right(boolean), public.tg_kl_seal_told(), public.tg_kl_seal_gate_cro(),
  public._kl_seal_people(uuid), public._kl_seal_problem(uuid, uuid), public._kl_seals(uuid), public._kl_seal_out(uuid, date), public._kl_seal_depot(uuid, uuid), public._kl_seal_keep();
delete from public._functions_before where migration = 4012;
notify pgrst, 'reload schema';
