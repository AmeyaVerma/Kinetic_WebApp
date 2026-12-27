-- Undo 3906. The rates and the NOC dates go only while there are none, so nothing typed is lost: a table or column with something in it stays and does no harm.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 3906 and signature = '(done)') then raise exception '3906 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.cfs_buy_tariffs) then raise exception 'There are buying rates. Keep a copy, empty cfs_buy_rates and cfs_buy_tariffs, then run this again. Nothing was changed. (The website before 3906 works with them in place.)'; end if;
  drop function public.cfs_save_buy_tariff(jsonb, jsonb);
  drop table public.cfs_buy_rates; drop table public.cfs_buy_tariffs;
  if not exists (select 1 from public.cfs_noc where valid_to is not null) then alter table public.cfs_noc drop column valid_to; end if;
  update public.cfs_partners p set noc_note = b.body from public._functions_before b where b.migration = 3906 and b.signature = '(noc note ' || p.id || ')';
  update public.cfs_charges c set active = false where code in ('buy_destuffing', 'buy_empty_lift', 'buy_loaded_lift', 'buy_empty_tpt_10', 'buy_empty_tpt_25', 'buy_ceiling', 'buy_empty_rent');
  delete from public.cfs_charges c where code in ('buy_destuffing', 'buy_empty_lift', 'buy_loaded_lift', 'buy_empty_tpt_10', 'buy_empty_tpt_25', 'buy_ceiling', 'buy_empty_rent') and not exists (select 1 from public.cfs_bill_lines l where l.charge_id = c.id or l.charge_code = c.code);
end $u$;
delete from public._functions_before where migration = 3906;
notify pgrst, 'reload schema';
