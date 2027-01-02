-- Undo of 4089 (kr/164). Nothing was stored.
set local lock_timeout = '5s';
do $$ begin if not exists (select 1 from public._functions_before where migration = 4089) then raise exception '4089 has not been run'; end if; end $$;
drop function public.money_figures(date), public.agent_soa_net();
delete from public._functions_before where migration = 4089;
notify pgrst, 'reload schema';
