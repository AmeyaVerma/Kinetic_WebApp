-- Undo of 4091 (kr/168). Nothing was stored.
set local lock_timeout = '5s';
do $$ begin if not exists (select 1 from public._functions_before where migration = 4091) then raise exception '4091 has not been run'; end if; end $$;
drop function public.report_figures();
delete from public._functions_before where migration = 4091;
notify pgrst, 'reload schema';
