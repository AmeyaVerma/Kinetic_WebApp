-- Undo 3501. The dates, the reasons given and the list of reminders stay; nothing is deleted.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
select cron.unschedule('kl-mto-remind');
drop trigger if exists zx_kl_bl_mto_guard on public.bls;
drop function if exists public.tg_kl_bl_mto_guard(), public.kl_bl_pass_mto(uuid, text), public.kl_mto_remind(), public._kl_mto_problem(uuid);
delete from public._functions_before where migration = 3501 and signature = '(done)';
