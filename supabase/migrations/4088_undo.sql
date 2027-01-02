-- Undo of 4088 (kr/163). Nothing was stored.
set local lock_timeout = '5s';
do $$ begin if not exists (select 1 from public._functions_before where migration = 4088) then raise exception '4088 has not been run'; end if; end $$;
drop function public.agent_figures();
delete from public._functions_before where migration = 4088;
notify pgrst, 'reload schema';
