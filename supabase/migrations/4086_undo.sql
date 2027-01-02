-- Undo of 4086 (kr/161). The typed credit limits are kept in _data_before_4086_undo_limits; the credit days stay on the customers.
set local lock_timeout = '5s';
do $$ begin if not exists (select 1 from public._functions_before where migration = 4086) then raise exception '4086 has not been run'; end if; end $$;
create table if not exists public._data_before_4086_undo_limits as select * from public.admin_figures where key = 'credit_limit';
revoke all on public._data_before_4086_undo_limits from public, anon, authenticated;
alter table public._data_before_4086_undo_limits enable row level security;
drop function public.customer_terms_save(jsonb), public.customer_figures(date), public._party_by_name(uuid, text);
delete from public.admin_figures where key = 'credit_limit';
alter table public.admin_figures drop constraint admin_figures_key_check;
alter table public.admin_figures add constraint admin_figures_key_check check (key in ('target_margin', 'margin_floor', 'target_teu', 'target_profit', 'target_customer_teu'));
delete from public._functions_before where migration = 4086;
notify pgrst, 'reload schema';
