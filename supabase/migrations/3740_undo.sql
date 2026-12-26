-- Undo 3740. Run it after the undo of 3749, 3742 and 3741. BL approvals are on the Approvals page again. What was sent and said is kept in its two tables, which no session can read.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.kl_bl_round_before(uuid), public.kl_bl_approval_say(uuid, text, boolean), public.kl_bl_approval_count(), public.kl_bl_approval_list(), public.kl_bl_send(uuid, text, jsonb), public._kl_bl_screen(text);
delete from public.kl_settings where key = 'bl_approval_screen';
delete from public.kl_settings where key = 'bl_si_compare';
delete from public._functions_before where migration = 3740;
notify pgrst, 'reload schema';
