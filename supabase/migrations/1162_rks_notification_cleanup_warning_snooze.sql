-- 1162 (final decisions, Part D): read notifications clear after 30 days, and "Snooze 7 days" on a warning row.
-- Nothing in this file runs on live until Ameya applies it.
--
--   1. purge_read_notifications(): deletes notifications that were read more than 30 days ago (unread ones stay). Runs nightly at
--      01:30 IST when pg_cron is on. The bell also hides read rows older than 30 days, so it looks right before this is applied.
--   2. rks_warning_snoozes: one row per person per warning they snoozed, with the date it comes back. A person reads and writes
--      only their own rows. Without this table the app keeps snoozes in the browser.

-- 1. Read notifications clear after 30 days ---------------------------------------------------------------------------------------
create or replace function public.purge_read_notifications() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare n integer;
begin
  delete from public.notifications where read_at is not null and read_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.purge_read_notifications() from public, anon, authenticated;

do $do$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-read-notifications';
    perform cron.schedule('purge-read-notifications', '0 20 * * *', 'select public.purge_read_notifications()');   -- 01:30 IST
  end if;
end $do$;

-- 2. Warning snoozes ------------------------------------------------------------------------------------------------------------
create table if not exists public.rks_warning_snoozes (
  tenant_id uuid not null,
  user_id uuid not null default auth.uid(),
  warning_key text not null,
  until date not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id, warning_key)
);
alter table public.rks_warning_snoozes enable row level security;
drop policy if exists "own warning snoozes" on public.rks_warning_snoozes;
create policy "own warning snoozes" on public.rks_warning_snoozes for all
  using (user_id = auth.uid() and tenant_id = (select public.auth_tenant_id()))
  with check (user_id = auth.uid() and tenant_id = (select public.auth_tenant_id()));
grant select, insert, update, delete on public.rks_warning_snoozes to authenticated;
