-- Undo 4024: no terminal tariff. Stops when tariffs were saved, so that nothing typed is lost (the loaded ones count too: take them out first when they are not needed).
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 4024 and signature = '(done)') then raise exception '4024 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.kl_terminal_tariffs) then raise exception 'Terminal tariffs were saved. Nothing was changed.'; end if;
end $u$;
drop function public.kl_tt_list(date), public.kl_tt_save(jsonb), public.kl_tt_history(text), public.kl_tariff_ports(), public._kl_tt_right(boolean), public._kl_tt_amt(jsonb, text);
drop table public.kl_terminal_tariffs;
drop function public._kl_tt_keep();
delete from public._functions_before where migration = 4024;
notify pgrst, 'reload schema';
