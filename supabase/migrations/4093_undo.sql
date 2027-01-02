-- Undo of 4093 (kr/171). The reports already made are kept in _data_before_4093_undo_md_reports.
set local lock_timeout = '5s';
do $$ begin if not exists (select 1 from public._functions_before where migration = 4093) then raise exception '4093 has not been run'; end if; end $$;
do $$ begin
  if to_regprocedure('cron.unschedule(text)') is not null and exists (select 1 from cron.job where jobname = 'md-month-end') then perform cron.unschedule('md-month-end'); end if;
end $$;
create table if not exists public._data_before_4093_undo_md_reports as select r.*, now() kept_at from public.md_reports r where false;
insert into public._data_before_4093_undo_md_reports select r.*, now() from public.md_reports r;
revoke all on public._data_before_4093_undo_md_reports from public, anon, authenticated;
alter table public._data_before_4093_undo_md_reports enable row level security;
drop function public.md_reports_month_end(), public.md_report_read(date), public.md_report_list(), public.md_report_make(date, text), public._md_report_month(date), public._md_report_part(date, text), public._md_report_parts();
drop table public.md_reports;
delete from public._functions_before where migration = 4093;
notify pgrst, 'reload schema';
