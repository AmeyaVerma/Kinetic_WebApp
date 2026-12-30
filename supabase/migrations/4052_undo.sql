-- Undo of 4052: the ocean freight on an invoice can be typed again. No invoice is changed.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4052) then raise exception '4052 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4052 and signature like 'public.%' loop execute r.body; end loop;
end $u$;
drop function public.booking_freight_sell(uuid, uuid);
drop function public._freight_sell_check(uuid);
drop function public._freight_sell(uuid, uuid);
drop function public._freight_sell_on(uuid);
drop function public._is_ocean_line(text);
delete from public._functions_before where migration = 4052;
notify pgrst, 'reload schema';
