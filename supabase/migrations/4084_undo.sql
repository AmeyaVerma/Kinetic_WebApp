-- Takes 4084 back. The rates typed through the page stay on their bookings; the figures Admins typed (target margin) are kept in _data_before_4084_undo_figures.
set local lock_timeout = '5s';
drop function public.rates_fill(uuid, boolean, jsonb, text), public.rates_board(), public._rates_rows(uuid, uuid), public._nv_boxes(uuid), public.admin_figure_save(text, text, numeric), public.admin_figures_read(), public._rates_admin();
create table if not exists public._data_before_4084_undo_figures as select * from public.admin_figures;
alter table public._data_before_4084_undo_figures enable row level security;
revoke all on public._data_before_4084_undo_figures from public, anon, authenticated;
drop table public.admin_figures;
delete from public._functions_before where migration = 4084;
notify pgrst, 'reload schema';
