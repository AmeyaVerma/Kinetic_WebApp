-- Undo 4010. Stops when anyone has accepted: that record must be kept.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $do$
begin
  if not exists (select 1 from public._functions_before where migration = 4010 and signature = '(done)') then raise exception '4010 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.staff_terms_acceptances) then raise exception 'People have accepted the staff terms. That record is kept. Nothing was changed.'; end if;
end $do$;
drop function public.staff_terms_overview(), public.set_staff_terms(text), public.accept_staff_terms(uuid), public.staff_terms_status();
drop table public.staff_terms_acceptances, public.staff_terms;
drop function public._staff_terms_kept();
delete from public._functions_before where migration = 4010;
notify pgrst, 'reload schema';
