-- Undo of 4077. Put the website back first. Nothing was stored by it: customers added to a Sales list and calls noted from the card stay, they are the person's own.
set local lock_timeout = '5s';
do $u$ begin if not exists (select 1 from public._functions_before where migration = 4077) then raise exception '4077 has not been run. Nothing was changed.'; end if; end $u$;
drop function public.who_to_call();
delete from public._functions_before where migration = 4077;
notify pgrst, 'reload schema';
