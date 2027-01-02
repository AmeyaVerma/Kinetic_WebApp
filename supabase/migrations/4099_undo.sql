-- Takes back 4099: the sell is free again after the Tax Invoice, and the Tax Invoice is not compared with it.
set local lock_timeout = '5s';
do $g$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4099) then raise exception '4099 is not on this database. Nothing was changed.'; end if;
  for r in select * from public._functions_before where migration = 4099 and signature <> '(done)' loop execute r.body; end loop;
end $g$;
drop trigger ab_sell_locked on public.ff_agent_rates;
drop trigger zz_sell_takes_back on public.ff_agent_rates;
drop trigger ac_sell_locked on public.booking_charges;
drop trigger zz_sell_takes_back on public.booking_charges;
drop function public.tg_sell_locked_ff(), public.tg_sell_locked_nv(), public.tg_sell_takes_back(), public.sell_lock(uuid, uuid), public._sell_lock_say(text, text, numeric), public._sell_lock_no(uuid, uuid, text, numeric), public._sell_locks(uuid, uuid);
delete from public._functions_before where migration = 4099;
notify pgrst, 'reload schema';
