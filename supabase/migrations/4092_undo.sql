-- Undo of 4092 (kr/169). The targets typed are kept in _data_before_4092_undo_targets.
set local lock_timeout = '5s';
do $$ begin if not exists (select 1 from public._functions_before where migration = 4092) then raise exception '4092 has not been run'; end if; end $$;
create table if not exists public._data_before_4092_undo_targets as select a.*, now() kept_at from public.admin_figures a where false;
insert into public._data_before_4092_undo_targets select a.*, now() from public.admin_figures a where a.key like 'target\_%' and a.key <> 'target_margin';
revoke all on public._data_before_4092_undo_targets from public, anon, authenticated;
alter table public._data_before_4092_undo_targets enable row level security;
delete from public.admin_figures where key like 'target\_%' and key <> 'target_margin';
drop function public.targets_save(text, jsonb);
alter table public.admin_figures drop constraint admin_figures_key_check;
alter table public.admin_figures add constraint admin_figures_key_check check (key in ('target_margin', 'margin_floor', 'target_teu', 'target_profit', 'target_customer_teu', 'credit_limit'));
delete from public._functions_before where migration = 4092;
notify pgrst, 'reload schema';
