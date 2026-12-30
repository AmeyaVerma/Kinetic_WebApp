-- Undo of 4070 (kr/123): the profit cards' reading and the typed tax rates. The rates typed are kept in _data_before_4070. Put the website back first.
set local lock_timeout = '5s';
do $once$ begin if not exists (select 1 from public._functions_before where migration = 4070) then raise exception '4070 is not there. Nothing was changed.'; end if; end $once$;
drop function public.profit_cards(date, date);
drop function public.profit_tax_rate_set(int, numeric);
create table if not exists public._data_before_4070 as select * from public.profit_tax_rates with no data;
insert into public._data_before_4070 select * from public.profit_tax_rates;
alter table public._data_before_4070 enable row level security;
revoke all on public._data_before_4070 from public, anon, authenticated;
drop table public.profit_tax_rates;
delete from public._functions_before where migration = 4070;
notify pgrst, 'reload schema';
